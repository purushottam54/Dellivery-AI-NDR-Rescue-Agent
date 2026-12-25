import type { SupabaseClient } from "@supabase/supabase-js";
import { TmsClient } from "@/lib/tms/client";
import { buildIdempotencyKey } from "@/lib/tms/idempotency";
import type { NdrReasonCode, TmsWriteAction } from "@/lib/tms/types";
import {
  getBrandSettings,
  isActionAllowed,
  resolveBrandLanguage,
} from "./brand-settings";
import { validateReattemptDay } from "./dates";
import { classifyIntentWithLlm } from "./llm-fallback";
import {
  containsPii,
  detectMessageLanguage,
  isAbuseMessage,
  isStopMessage,
  parseAddressMessage,
  parseIntentDeterministic,
} from "./parsers";
import {
  getBookedSlotTemplate,
  getConfirmTemplate,
  getInvalidDateTemplate,
  getOpeningTemplate,
  TEMPLATES,
} from "./templates";
import type {
  AddressPendingPayload,
  ConversationRecord,
  ConversationState,
  Language,
  PendingAction,
  PendingPayload,
  ReattemptPendingPayload,
  ShipmentContext,
} from "./types";

/**
 * reason_code only determines the initial state and opening message.
 * From any state, the customer can switch to any outcome.
 */
export function getInitialStateForReason(
  reasonCode: NdrReasonCode
): ConversationState {
  switch (reasonCode) {
    case "ADDRESS_ISSUE":
      return "AWAITING_ADDRESS";
    case "COD_NOT_READY":
      return "AWAITING_PAYMENT_CHOICE";
    case "CUSTOMER_REFUSED":
      return "AWAITING_RTO_CONFIRM";
    case "CUSTOMER_NOT_REACHABLE":
    case "FUTURE_DELIVERY_REQUESTED":
    default:
      return "AWAITING_SLOT";
  }
}

export function getOpeningReply(
  reasonCode: NdrReasonCode,
  language: Language,
  brand = ""
): string {
  const settings = getBrandSettings(brand);
  const resolvedLang = resolveBrandLanguage(language, settings);
  const base = getOpeningTemplate(reasonCode, resolvedLang);
  if (settings.tone === "formal" && resolvedLang === "en") {
    return base.replace(/^Hi!/, "Hello,");
  }
  return base;
}

function mapActionToTmsAction(action: PendingAction): TmsWriteAction {
  switch (action) {
    case "reattempt":
      return "reattempt";
    case "address_update":
      return "address";
    case "prepaid":
      return "payment-mode";
    case "rto":
      return "rto";
  }
}

function mapStateToDbStatus(state: ConversationState): string {
  switch (state) {
    case "RESOLVED":
      return "resolved";
    case "OPTED_OUT":
      return "opted_out";
    case "CLOSED":
      return "closed";
    case "HANDOVER":
      return "handover";
    default:
      return "active";
  }
}

export interface TurnDependencies {
  supabase: SupabaseClient;
  tms: TmsClient;
  now?: Date;
}

export interface TurnResult {
  replies: string[];
  state: ConversationState;
  status: string;
}

/**
 * Executes a TMS write with per-write idempotency deduplication.
 * - Blocks duplicate writes for the same (shipment_id, idempotency_key).
 * - Allows different later writes (different action or payload) on the same conversation.
 * - Never tells the customer a change is done unless the TMS write is confirmed.
 */
async function executeConfirmedWrite(
  deps: TurnDependencies,
  conversation: ConversationRecord,
  shipment: ShipmentContext,
  action: PendingAction,
  payload: PendingPayload
): Promise<{ ok: true; reply: string } | { ok: false; reply: string }> {
  const { supabase, tms } = deps;
  const lang = conversation.language;
  const tmsAction = mapActionToTmsAction(action);

  const tmsBody =
    action === "reattempt"
      ? {
          date: (payload as ReattemptPendingPayload).date,
          slot: (payload as ReattemptPendingPayload).slot,
        }
      : payload;

  const idempotencyKey = buildIdempotencyKey(shipment.awb, tmsAction, tmsBody);

  // Per-write dedupe: if this exact (shipment_id, idempotency_key) already succeeded,
  // do not call the TMS again. A different later write has a different key and proceeds.
  const { data: existingWrite } = await supabase
    .from("timeline_events")
    .select("id")
    .eq("shipment_id", shipment.id)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingWrite) {
    return { ok: true, reply: TEMPLATES.resolved[action][lang] };
  }

  try {
    let writeResult;
    if (action === "reattempt") {
      const p = payload as ReattemptPendingPayload;
      writeResult = await tms.scheduleReattempt(shipment.awb, {
        date: p.date,
        slot: p.slot,
      });
    } else if (action === "address_update") {
      const p = payload as AddressPendingPayload;
      writeResult = await tms.updateAddress(shipment.awb, {
        line1: p.line1,
        landmark: p.landmark,
        city: p.city,
        pincode: p.pincode,
      });
    } else if (action === "prepaid") {
      writeResult = await tms.switchToPrepaid(shipment.awb, { mode: "prepaid" });
    } else {
      const p = payload as { reason: string };
      writeResult = await tms.markRto(shipment.awb, { reason: p.reason });
    }

    // Record successful write in timeline_events
    await supabase.from("timeline_events").insert({
      shipment_id: shipment.id,
      awb: shipment.awb,
      event_type: `tms_${action}`,
      idempotency_key: writeResult.idempotencyKey,
      payload: {
        ...(tmsBody as Record<string, unknown>),
        result: "success",
        reconciled: writeResult.reconciled,
      },
      tms_response: writeResult.data as Record<string, unknown>,
    });

    await supabase
      .from("shipments")
      .update({
        status: action === "rto" ? "rto" : "rescued",
        outcome: action,
        updated_at: new Date().toISOString(),
      })
      .eq("id", shipment.id);

    return { ok: true, reply: TEMPLATES.resolved[action][lang] };
  } catch {
    // Write failed after retries & timeline check -> hand over to desk, never fake success
    await supabase.from("timeline_events").insert({
      shipment_id: shipment.id,
      awb: shipment.awb,
      event_type: `tms_${action}_failed`,
      payload: { ...(tmsBody as Record<string, unknown>), result: "failed" },
    });
    return { ok: false, reply: TEMPLATES.handover[lang] };
  }
}

/**
 * Processes one customer message through the conversation state machine.
 * Order per message:
 * 1. If already OPTED_OUT -> send nothing more.
 * 2. STOP check (works in EVERY state, including RESOLVED).
 * 3. Abuse check -> close politely.
 * 4. Address/PII gate -> never send address-collection or PII messages to the LLM.
 * 5. Intent classification & state transition.
 */
export async function processCustomerTurn(
  deps: TurnDependencies,
  conversation: ConversationRecord,
  shipment: ShipmentContext,
  text: string
): Promise<TurnResult> {
  const { supabase, tms } = deps;
  const now = deps.now ?? new Date();

  const settings = getBrandSettings(shipment.brand);
  // Detect language from what the customer actually typed, constrained by brand's allowed languages
  const detectedLang = detectMessageLanguage(text);
  const lang: Language = resolveBrandLanguage(
    detectedLang ?? conversation.language,
    settings
  );
  const convWithLang: ConversationRecord = { ...conversation, language: lang };

  // After STOP (either on this conversation or another order under the SAME TMS key), send nothing more.
  if (conversation.state === "OPTED_OUT") {
    return { replies: [], state: "OPTED_OUT", status: "opted_out" };
  }
  const tmsKeyHash = tms.getKeyHash();
  const { data: optedOutPhone } = await supabase
    .from("opt_outs")
    .select("id")
    .eq("phone", shipment.customer_phone)
    .eq("tms_key_hash", tmsKeyHash)
    .maybeSingle();
  if (optedOutPhone) {
    return { replies: [], state: "OPTED_OUT", status: "opted_out" };
  }

  // Persist customer message and timeline event in parallel
  const nextTurnCount = conversation.turn_count + 1;
  await Promise.all([
    supabase.from("messages").insert({
      conversation_id: conversation.id,
      sender: "customer",
      body: text,
    }),
    supabase.from("timeline_events").insert({
      shipment_id: shipment.id,
      awb: shipment.awb,
      event_type: "customer_reply",
      payload: { turn: nextTurnCount, language: lang },
    }),
  ]);

  // Helper to persist agent reply (1 or more bubbles), timeline event, and updated state in parallel
  const finish = async (
    nextState: ConversationState,
    reply: string | string[] | null,
    pendingAction: PendingAction | null = conversation.pending_action,
    pendingPayload: PendingPayload | null = conversation.pending_payload,
    timelineEvent?: { event_type: string; payload: Record<string, unknown> }
  ): Promise<TurnResult> => {
    const status = mapStateToDbStatus(nextState);
    const repliesList = Array.isArray(reply)
      ? reply.filter(Boolean)
      : reply
        ? [reply]
        : [];

    const ops: Array<PromiseLike<unknown>> = [
      supabase
        .from("conversations")
        .update({
          language: lang,
          state: nextState,
          status,
          pending_action: pendingAction,
          pending_payload: pendingPayload,
          turn_count: nextTurnCount,
          resolved_at:
            nextState === "RESOLVED" || nextState === "OPTED_OUT" || nextState === "CLOSED"
              ? new Date().toISOString()
              : null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", conversation.id),
    ];

    if (repliesList.length > 0) {
      ops.push(
        supabase.from("messages").insert(
          repliesList.map((body) => ({
            conversation_id: conversation.id,
            sender: "agent",
            body,
          }))
        )
      );
    }

    if (timelineEvent) {
      ops.push(
        supabase.from("timeline_events").insert({
          shipment_id: shipment.id,
          awb: shipment.awb,
          event_type: timelineEvent.event_type,
          payload: timelineEvent.payload,
        })
      );
    }

    await Promise.all(ops);

    return {
      replies: repliesList,
      state: nextState,
      status,
    };
  };

  // 1. STOP check — works in EVERY state, even after RESOLVED
  if (isStopMessage(text)) {
    let tmsSynced = false;
    try {
      await tms.optOut(shipment.awb, {});
      tmsSynced = true;
    } catch {
      // Still record local opt-out so we never message again
      tmsSynced = false;
    }

    await supabase.from("opt_outs").upsert(
      {
        phone: shipment.customer_phone,
        tms_key_hash: tmsKeyHash,
        awb: shipment.awb,
        reason: "customer_stop",
        tms_synced: tmsSynced,
      },
      { onConflict: "phone,tms_key_hash" }
    );

    await supabase.from("timeline_events").insert({
      shipment_id: shipment.id,
      awb: shipment.awb,
      event_type: "opt_out",
      payload: { tms_synced: tmsSynced },
    });

    return finish("OPTED_OUT", TEMPLATES.optOut[lang], null, null);
  }

  // 2. Abuse check — end politely without marking RTO
  if (isAbuseMessage(text)) {
    return finish("CLOSED", TEMPLATES.closePolitely[lang], null, null, {
      event_type: "closed_politely",
      payload: { reason: "abuse" },
    });
  }

  // 3. Deterministic intent classification (and strict PII / address-collection gate)
  let intent = parseIntentDeterministic(text, now);

  const isCollectingAddress = conversation.state === "AWAITING_ADDRESS";
  if (
    intent.type === "unknown" &&
    !isCollectingAddress &&
    !containsPii(text)
  ) {
    intent = await classifyIntentWithLlm(text);
  }

  // Handle explicit supported language switch ("in english", "hindi me", "tamil please")
  if (intent.type === "switch_language") {
    const switchedLang = resolveBrandLanguage(intent.language, settings);
    const question =
      conversation.state === "AWAITING_CONFIRMATION" &&
      conversation.pending_action &&
      conversation.pending_payload
        ? getConfirmTemplate(
            switchedLang,
            conversation.pending_action,
            conversation.pending_payload
          )
        : conversation.turn_count === 0
          ? getOpeningReply(shipment.reason_code, switchedLang, shipment.brand)
          : TEMPLATES.askAgain[switchedLang];

    return finish(
      conversation.state,
      question,
      conversation.pending_action,
      conversation.pending_payload,
      {
        event_type: "language_switched",
        payload: { language: switchedLang },
      }
    );
  }

  // Handle unsupported language request (reply once, then continue with delivery question)
  if (intent.type === "unsupported_language") {
    const { data: priorNotice } = await supabase
      .from("timeline_events")
      .select("id")
      .eq("shipment_id", shipment.id)
      .eq("event_type", "unsupported_language_notified")
      .maybeSingle();

    const deliveryQuestion =
      conversation.turn_count === 0
        ? getOpeningReply(shipment.reason_code, lang, shipment.brand)
        : TEMPLATES.askAgain[lang];

    if (!priorNotice) {
      return finish(
        conversation.state,
        [
          "I can help in English, Hindi, Hinglish or Tamil.",
          deliveryQuestion,
        ],
        conversation.pending_action,
        conversation.pending_payload,
        {
          event_type: "unsupported_language_notified",
          payload: { supported: ["en", "hi", "hinglish", "ta"] },
        }
      );
    }

    return finish(conversation.state, deliveryQuestion);
  }

  // Handle "when is my delivery?" -> reply with booked date and slot (no handover)
  if (intent.type === "delivery_status_query") {
    const { data: events } = await supabase
      .from("timeline_events")
      .select("event_type, payload")
      .eq("shipment_id", shipment.id)
      .eq("event_type", "tms_reattempt");

    const booked = (events ?? []).find((ev) => {
      const p = ev.payload as Record<string, unknown> | null;
      return Boolean(p?.date && p?.slot);
    });

    if (booked) {
      const p = booked.payload as { date: string; slot: string };
      return finish(
        conversation.state,
        getBookedSlotTemplate(lang, p.date, p.slot),
        conversation.pending_action,
        conversation.pending_payload,
        {
          event_type: "delivery_status_answered",
          payload: { date: p.date, slot: p.slot },
        }
      );
    }

    // Fallback: check TMS shipment timeline directly
    try {
      const tmsShip = await tms.getShipment(shipment.awb);
      const tmsBooked = (tmsShip.timeline ?? []).find((e) => {
        const lbl = String(e.event ?? e.type ?? "").toLowerCase();
        return lbl.includes("reattempt") && (e.date || e.detail);
      });
      if (tmsBooked) {
        const detailParts = String(tmsBooked.detail ?? "").split(" ");
        const date = String(tmsBooked.date ?? detailParts[0] ?? "");
        const slot = String(tmsBooked.slot ?? detailParts[1] ?? "");
        if (date && slot) {
          return finish(
            conversation.state,
            getBookedSlotTemplate(lang, date, slot),
            conversation.pending_action,
            conversation.pending_payload
          );
        }
      }
    } catch {
      // Ignore TMS lookup error and ask for slot politely
    }

    return finish("AWAITING_SLOT", TEMPLATES.noBookingYet[lang], null, null);
  }

  // Handle off-topic and refund/discount asks without losing current state
  if (intent.type === "off_topic") {
    return finish(
      conversation.state,
      TEMPLATES.redirect[lang],
      conversation.pending_action,
      conversation.pending_payload,
      { event_type: "agent_redirect", payload: { state: conversation.state } }
    );
  }
  if (intent.type === "no_promise") {
    return finish(
      conversation.state,
      TEMPLATES.noPromise[lang],
      conversation.pending_action,
      conversation.pending_payload,
      { event_type: "agent_no_promise", payload: { state: conversation.state } }
    );
  }

  // Handle confirmation when awaiting confirmation
  if (
    conversation.state === "AWAITING_CONFIRMATION" &&
    conversation.pending_action &&
    conversation.pending_payload
  ) {
    if (intent.type === "confirm_yes") {
      const writeOutcome = await executeConfirmedWrite(
        deps,
        convWithLang,
        shipment,
        conversation.pending_action,
        conversation.pending_payload
      );
      if (writeOutcome.ok) {
        return finish("RESOLVED", writeOutcome.reply, null, null);
      }
      return finish("HANDOVER", writeOutcome.reply, null, null, {
        event_type: "handover",
        payload: { reason: "tms_write_failed" },
      });
    }
    if (intent.type === "confirm_no") {
      return finish(
        "AWAITING_SLOT",
        TEMPLATES.askAgain[lang],
        null,
        null
      );
    }
    // Otherwise fall through: customer may be switching to a different outcome!
  }

  // Handle "I never ordered this" / RTO confirmation once
  if (intent.type === "rto") {
    if (!isActionAllowed("rto", settings)) {
      return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
        event_type: "brand_action_disallowed",
        payload: { action: "rto" },
      });
    }
    const rtoPayload: PendingPayload = {
      reason: intent.neverOrdered ? "customer_never_ordered" : "customer_refused",
    };
    return finish(
      "AWAITING_CONFIRMATION",
      getConfirmTemplate(lang, "rto", rtoPayload),
      "rto",
      rtoPayload,
      { event_type: "confirmation_requested", payload: { action: "rto" } }
    );
  }

  // Handle prepaid switch from any state
  if (intent.type === "prepaid") {
    if (!isActionAllowed("prepaid", settings)) {
      return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
        event_type: "brand_action_disallowed",
        payload: { action: "prepaid" },
      });
    }
    const prepaidPayload: PendingPayload = { mode: "prepaid" };
    return finish(
      "AWAITING_CONFIRMATION",
      getConfirmTemplate(lang, "prepaid", prepaidPayload),
      "prepaid",
      prepaidPayload,
      { event_type: "confirmation_requested", payload: { action: "prepaid" } }
    );
  }

  // Handle reattempt slot & IST date validation from any state
  if (intent.type === "reattempt") {
    if (!isActionAllowed("reattempt", settings)) {
      return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
        event_type: "brand_action_disallowed",
        payload: { action: "reattempt" },
      });
    }
    const dateCheck = validateReattemptDay(intent.dayOffset, now);
    if (!dateCheck.valid) {
      return finish(
        "AWAITING_SLOT",
        getInvalidDateTemplate(lang, dateCheck.reason, dateCheck.validDates),
        null,
        null
      );
    }
    const payload: ReattemptPendingPayload = {
      date: dateCheck.dateStr,
      day_offset: intent.dayOffset,
      slot: intent.slot,
    };
    return finish(
      "AWAITING_CONFIRMATION",
      getConfirmTemplate(lang, "reattempt", payload),
      "reattempt",
      payload,
      {
        event_type: "confirmation_requested",
        payload: { action: "reattempt", date: dateCheck.dateStr, slot: intent.slot },
      }
    );
  }

  if (intent.type === "reattempt_incomplete") {
    // If customer is correcting just the date (or just the slot) before confirming,
    // keep the other field from the pending reattempt payload and ask to confirm the new one.
    const prev =
      conversation.state === "AWAITING_CONFIRMATION" &&
      conversation.pending_action === "reattempt"
        ? (conversation.pending_payload as ReattemptPendingPayload | null)
        : null;

    const mergedDayOffset = intent.dayOffset ?? prev?.day_offset;
    const mergedSlot = intent.slot ?? prev?.slot;

    if (mergedDayOffset !== undefined) {
      const dateCheck = validateReattemptDay(mergedDayOffset, now);
      if (!dateCheck.valid) {
        return finish(
          "AWAITING_SLOT",
          getInvalidDateTemplate(lang, dateCheck.reason, dateCheck.validDates),
          null,
          null
        );
      }
      if (mergedSlot !== undefined) {
        const payload: ReattemptPendingPayload = {
          date: dateCheck.dateStr,
          day_offset: mergedDayOffset,
          slot: mergedSlot,
        };
        return finish(
          "AWAITING_CONFIRMATION",
          getConfirmTemplate(lang, "reattempt", payload),
          "reattempt",
          payload,
          {
            event_type: "confirmation_requested",
            payload: { action: "reattempt", date: dateCheck.dateStr, slot: mergedSlot },
          }
        );
      }
    }

    return finish("AWAITING_SLOT", TEMPLATES.incompleteSlot[lang], null, null);
  }

  // Handle address update (parsed strictly in code, never LLM)
  if (intent.type === "address_update" || isCollectingAddress) {
    if (!isActionAllowed("address_update", settings)) {
      return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
        event_type: "brand_action_disallowed",
        payload: { action: "address_update" },
      });
    }
    const parsed =
      intent.type === "address_update"
        ? intent
        : parseAddressMessage(text);

    const prev = (
      conversation.pending_action === "address_update"
        ? conversation.pending_payload
        : null
    ) as Partial<AddressPendingPayload> | null;

    // Preserve house number/line1 and landmark across turns while asking for a new pincode
    const line1 = parsed.line1 || prev?.line1 || "";
    const landmark = parsed.landmark || prev?.landmark || "";
    const rawPin = parsed.rawPincode;
    const validPin = parsed.pincode || prev?.pincode || "";
    const prevRejectedCount = prev?.rejected_pincode_count ?? 0;

    // If customer supplied a non-6-digit pincode (e.g. 5 digits), reject or handover after 2
    if (rawPin && !parsed.pincode) {
      const nextRejectedCount = prevRejectedCount + 1;
      if (nextRejectedCount >= 2) {
        return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
          event_type: "handover",
          payload: { reason: "pincode_rejected_twice" },
        });
      }
      return finish(
        "AWAITING_ADDRESS",
        TEMPLATES.invalidPincode[lang],
        "address_update",
        {
          line1,
          landmark,
          city: shipment.city,
          pincode: "",
          rejected_pincode_count: nextRejectedCount,
        }
      );
    }

    if (!line1 || !validPin) {
      return finish(
        "AWAITING_ADDRESS",
        TEMPLATES.missingAddressParts[lang],
        "address_update",
        {
          line1,
          landmark,
          city: shipment.city,
          pincode: validPin,
          rejected_pincode_count: prevRejectedCount,
        }
      );
    }

    // Check pincode serviceability with the conversation's TMS client before confirming
    try {
      const check = await tms.checkPincode(validPin);
      if (check.valid === false || !check.serviceable) {
        const nextRejectedCount = prevRejectedCount + 1;
        if (nextRejectedCount >= 2) {
          return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
            event_type: "handover",
            payload: { reason: "pincode_rejected_twice" },
          });
        }
        const msg =
          check.valid === false
            ? TEMPLATES.invalidPincode[lang]
            : TEMPLATES.unserviceablePincode[lang];
        return finish(
          "AWAITING_ADDRESS",
          msg,
          "address_update",
          {
            line1,
            landmark,
            city: shipment.city,
            pincode: "",
            rejected_pincode_count: nextRejectedCount,
          }
        );
      }
    } catch {
      // Timeout, 429, 500, or auth error: never say "not serviceable", hand over to desk
      return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
        event_type: "handover",
        payload: { reason: "pincode_check_failed" },
      });
    }

    const addrPayload: AddressPendingPayload = {
      line1,
      landmark,
      city: shipment.city,
      pincode: validPin,
    };

    return finish(
      "AWAITING_CONFIRMATION",
      getConfirmTemplate(lang, "address_update", addrPayload),
      "address_update",
      addrPayload,
      {
        event_type: "confirmation_requested",
        payload: { action: "address_update", pincode: validPin },
      }
    );
  }

  // Fallback for unknown intent
  if (conversation.turn_count >= 2) {
    return finish("HANDOVER", TEMPLATES.handover[lang], null, null, {
      event_type: "handover",
      payload: { reason: "unclear_after_retries" },
    });
  }
  return finish(conversation.state, TEMPLATES.askAgain[lang]);
}
