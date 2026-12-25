import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, hashTmsKey } from "@/lib/crypto/secrets";
import { TEMPLATES } from "./templates";
import type { Language } from "./types";

export interface ReminderRunResult {
  remindersSent: number;
  escalatedToHandover: number;
  skippedOptOuts: number;
}

export function getReminderWaitMinutes(): number {
  const raw = Number(process.env.REMINDER_WAIT_MINUTES ?? "30");
  return Number.isFinite(raw) && raw >= 0 ? raw : 30;
}

export function getHandoverWaitMinutes(): number {
  const raw = Number(process.env.HANDOVER_WAIT_MINUTES ?? "60");
  return Number.isFinite(raw) && raw >= 0 ? raw : 60;
}

/**
 * Two-stage no-reply rule (excludes test eval chats where is_eval = true):
 * 1. After REMINDER_WAIT_MINUTES with no reply, send ONE polite reminder.
 * 2. After HANDOVER_WAIT_MINUTES following the reminder, hand over to desk (never RTO).
 * Running this job twice in a row does nothing on the second run.
 */
export async function processNoReplyReminders(
  supabase: SupabaseClient,
  options: {
    reminderWaitMinutes?: number;
    handoverWaitMinutes?: number;
    now?: Date;
  } = {}
): Promise<ReminderRunResult> {
  const now = options.now ?? new Date();
  const reminderWaitMs =
    (options.reminderWaitMinutes ?? getReminderWaitMinutes()) * 60_000;
  const handoverWaitMs =
    (options.handoverWaitMinutes ?? getHandoverWaitMinutes()) * 60_000;

  const reminderCutoffIso = new Date(now.getTime() - reminderWaitMs).toISOString();
  const escalateCutoffIso = new Date(now.getTime() - handoverWaitMs).toISOString();

  let remindersSent = 0;
  let escalatedToHandover = 0;
  let skippedOptOuts = 0;

  // Stage 2 first: escalate previously reminded conversations whose handover wait elapsed
  const { data: dueForHandover } = await supabase
    .from("conversations")
    .select("id, shipment_id, awb")
    .eq("is_eval", false)
    .eq("status", "reminder_sent")
    .eq("turn_count", 0)
    .lte("reminder_sent_at", escalateCutoffIso);

  for (const conv of dueForHandover ?? []) {
    await Promise.all([
      supabase
        .from("conversations")
        .update({
          status: "handover",
          state: "HANDOVER",
          updated_at: now.toISOString(),
        })
        .eq("id", conv.id),
      supabase.from("timeline_events").insert({
        shipment_id: conv.shipment_id,
        awb: conv.awb,
        event_type: "no_reply_handover",
        payload: { reason: "no_reply_after_reminder" },
      }),
    ]);
    escalatedToHandover += 1;
  }

  // Stage 1: send one reminder to active non-eval conversations with no reply
  const { data: dueForReminder } = await supabase
    .from("conversations")
    .select("id, shipment_id, awb, language, tms_api_key_enc, created_at")
    .eq("is_eval", false)
    .eq("status", "active")
    .eq("turn_count", 0)
    .is("reminder_sent_at", null)
    .lte("created_at", reminderCutoffIso);

  for (const conv of dueForReminder ?? []) {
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

    // Atomically claim this conversation BEFORE inserting the reminder message
    // so two concurrent jobs can never send two reminders to the same chat.
    const { data: claimed } = await supabase
      .from("conversations")
      .update({
        status: "reminder_sent",
        reminder_sent_at: now.toISOString(),
        updated_at: now.toISOString(),
      })
      .eq("id", conv.id)
      .eq("status", "active")
      .is("reminder_sent_at", null)
      .select("id");

    if (!claimed || claimed.length === 0) {
      continue;
    }

    const lang = (conv.language as Language) ?? "en";
    const reminderText =
      TEMPLATES.noReplyReminder[lang] ?? TEMPLATES.noReplyReminder.en;

    await Promise.all([
      supabase.from("messages").insert({
        conversation_id: conv.id,
        sender: "agent",
        body: reminderText,
        template_id: "no_reply_reminder",
      }),
      supabase.from("timeline_events").insert({
        shipment_id: conv.shipment_id,
        awb: conv.awb,
        event_type: "no_reply_reminder_sent",
        payload: { language: lang },
      }),
    ]);

    remindersSent += 1;
  }

  return { remindersSent, escalatedToHandover, skippedOptOuts };
}
