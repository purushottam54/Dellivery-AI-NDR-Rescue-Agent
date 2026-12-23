import type { DeliverySlot } from "@/lib/tms/types";
import { containsPii } from "./parsers";
import type { ClassifiedIntent } from "./types";

/**
 * Optional LLM intent classifier for non-PII ambiguous messages.
 * - Never called if GEMINI_API_KEY is unset.
 * - Never called if the message contains PII (phone/address) or while collecting address.
 * - Only returns validated JSON mapped to ClassifiedIntent.
 */
export async function classifyIntentWithLlm(
  text: string
): Promise<ClassifiedIntent> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || containsPii(text)) {
    return { type: "unknown" };
  }

  const prompt = [
    "Classify this customer delivery message into JSON only.",
    'Allowed intents: "reattempt", "prepaid", "rto", "no_promise", "off_topic", "confirm_yes", "confirm_no", "unknown".',
    'Schema: {"intent": string, "day_offset": number|null, "slot": "morning"|"afternoon"|"evening"|null, "never_ordered": boolean|null}.',
    `Message: ${JSON.stringify(text)}`,
  ].join("\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_500);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0,
          },
        }),
      }
    );

    clearTimeout(timer);
    if (!res.ok) return { type: "unknown" };

    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return { type: "unknown" };

    const parsed = JSON.parse(rawText) as {
      intent?: unknown;
      day_offset?: unknown;
      slot?: unknown;
      never_ordered?: unknown;
    };

    switch (parsed.intent) {
      case "prepaid":
        return { type: "prepaid" };
      case "rto":
        return { type: "rto", neverOrdered: Boolean(parsed.never_ordered) };
      case "no_promise":
        return { type: "no_promise" };
      case "off_topic":
        return { type: "off_topic" };
      case "confirm_yes":
        return { type: "confirm_yes" };
      case "confirm_no":
        return { type: "confirm_no" };
      case "reattempt": {
        const d = parsed.day_offset;
        const s = parsed.slot;
        const validSlot =
          s === "morning" || s === "afternoon" || s === "evening"
            ? (s as DeliverySlot)
            : undefined;
        const validDay =
          typeof d === "number" && Number.isInteger(d) ? d : undefined;
        if (validDay !== undefined && validSlot !== undefined) {
          return { type: "reattempt", dayOffset: validDay, slot: validSlot };
        }
        return {
          type: "reattempt_incomplete",
          dayOffset: validDay,
          slot: validSlot,
        };
      }
      default:
        return { type: "unknown" };
    }
  } catch {
    clearTimeout(timer);
    return { type: "unknown" };
  }
}
