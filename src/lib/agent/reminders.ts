import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, hashTmsKey } from "@/lib/crypto/secrets";
import { TEMPLATES } from "./templates";
import type { Language } from "./types";

export interface ReminderRunResult {
  remindersSent: number;
  escalatedToHandover: number;
  skippedOptOuts: number;
}

/**
 * Sends at most ONE reminder to active conversations with no customer reply,
 * and escalates unanswered reminded conversations to the ops desk (never RTO on silence).
 */
export async function processNoReplyReminders(
  supabase: SupabaseClient,
  options: {
    minAgeMinutes?: number;
    escalateAfterMinutes?: number;
    now?: Date;
  } = {}
): Promise<ReminderRunResult> {
  const now = options.now ?? new Date();
  const minAgeMs = (options.minAgeMinutes ?? 30) * 60_000;
  const escalateMs = (options.escalateAfterMinutes ?? 60) * 60_000;

  const reminderCutoffIso = new Date(now.getTime() - minAgeMs).toISOString();
  const escalateCutoffIso = new Date(now.getTime() - escalateMs).toISOString();

  let remindersSent = 0;
  let escalatedToHandover = 0;
  let skippedOptOuts = 0;

  // 1. Find active conversations with zero customer turns and no reminder sent yet
  const { data: dueForReminder } = await supabase
    .from("conversations")
    .select("id, shipment_id, awb, language, tms_api_key_enc, created_at")
    .eq("status", "active")
    .eq("turn_count", 0)
    .is("reminder_sent_at", null)
    .lte("created_at", reminderCutoffIso);

  for (const conv of dueForReminder ?? []) {
    // Check if customer phone opted out on any order
    const { data: shipment } = await supabase
      .from("shipments")
      .select("customer_phone")
      .eq("id", conv.shipment_id)
      .maybeSingle();

    if (shipment?.customer_phone) {
      const rawKey = conv.tms_api_key_enc
        ? decryptSecret(conv.tms_api_key_enc as string)
        : process.env.TMS_API_KEY?.trim() ?? "";
      const optQuery = supabase
        .from("opt_outs")
        .select("id")
        .eq("phone", shipment.customer_phone);
      const { data: optOut } = rawKey
        ? await optQuery.eq("tms_key_hash", hashTmsKey(rawKey)).maybeSingle()
        : await optQuery.maybeSingle();

      if (optOut) {
        await supabase
          .from("conversations")
          .update({
            status: "opted_out",
            state: "OPTED_OUT",
            updated_at: now.toISOString(),
          })
          .eq("id", conv.id);
        skippedOptOuts += 1;
        continue;
      }
    }

    const lang = (conv.language as Language) ?? "en";
    const reminderText =
      TEMPLATES.noReplyReminder[lang] ?? TEMPLATES.noReplyReminder.en;

    await supabase.from("messages").insert({
      conversation_id: conv.id,
      sender: "agent",
      body: reminderText,
      template_id: "no_reply_reminder",
    });

    await supabase
      .from("conversations")
      .update({
        status: "reminder_sent",
        reminder_sent_at: now.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("id", conv.id);

    remindersSent += 1;
  }

  // 2. Escalate reminded conversations that still have no reply -> handover to desk (never RTO)
  const { data: dueForHandover } = await supabase
    .from("conversations")
    .select("id")
    .eq("status", "reminder_sent")
    .eq("turn_count", 0)
    .lte("reminder_sent_at", escalateCutoffIso);

  for (const conv of dueForHandover ?? []) {
    await supabase
      .from("conversations")
      .update({
        status: "handover",
        state: "HANDOVER",
        updated_at: now.toISOString(),
      })
      .eq("id", conv.id);
    escalatedToHandover += 1;
  }

  return { remindersSent, escalatedToHandover, skippedOptOuts };
}
