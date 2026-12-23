import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { normalizeLanguage } from "@/lib/agent/parsers";
import {
  getInitialStateForReason,
  getOpeningReply,
  processCustomerTurn,
} from "@/lib/agent/state-machine";
import type { ConversationRecord, ShipmentContext } from "@/lib/agent/types";
import { decryptSecret, encryptSecret, hashTmsKey } from "@/lib/crypto/secrets";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TmsApiError, TmsClient } from "@/lib/tms/client";

const LOCK_TTL_MS = 30_000;

export interface EvalDeps {
  supabase?: SupabaseClient;
  createTmsClient?: (apiKey: string) => TmsClient;
  now?: () => Date;
}

export function isEvalApiEnabled(): boolean {
  return process.env.EVAL_API_ENABLED?.trim().toLowerCase() === "true";
}

function defaultTmsFactory(apiKey: string): TmsClient {
  return new TmsClient({
    apiKey,
    baseUrl: process.env.TMS_BASE_URL,
  });
}

export async function handleCreateEvalConversation(
  body: unknown,
  deps: EvalDeps = {}
): Promise<NextResponse> {
  if (!isEvalApiEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const record = body as Record<string, unknown>;
  // Reject disallowed override fields such as reason_code
  if ("reason_code" in record) {
    return NextResponse.json(
      { error: "reason_code is not accepted; it is read from the TMS" },
      { status: 400 }
    );
  }

  const awb = typeof record.awb === "string" ? record.awb.trim() : "";
  const tmsApiKey =
    typeof record.tms_api_key === "string" ? record.tms_api_key.trim() : "";

  if (!awb || !tmsApiKey) {
    return NextResponse.json(
      { error: "Both awb and tms_api_key are required" },
      { status: 400 }
    );
  }

  const supabase = deps.supabase ?? createServerSupabaseClient();
  const tms = (deps.createTmsClient ?? defaultTmsFactory)(tmsApiKey);
  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();

  // Read that shipment's NDR from the TMS using the provided tms_api_key
  let ndrEvent;
  try {
    const res = await tms.listNdrs({ awb });
    ndrEvent = res.events[0];
  } catch (err) {
    if (err instanceof TmsApiError) {
      return NextResponse.json(
        { error: "Failed to read NDR from TMS" },
        { status: err.status >= 500 ? 502 : err.status }
      );
    }
    return NextResponse.json(
      { error: "Failed to read NDR from TMS" },
      { status: 502 }
    );
  }

  if (!ndrEvent) {
    return NextResponse.json(
      { error: "NDR not found for AWB" },
      { status: 404 }
    );
  }

  // Upsert shipment record
  const { data: shipment, error: shipErr } = await supabase
    .from("shipments")
    .upsert(
      {
        awb: ndrEvent.awb,
        ndr_id: ndrEvent.ndr_id,
        brand: ndrEvent.brand,
        reason_code: ndrEvent.reason_code,
        courier_remark: ndrEvent.courier_remark,
        attempt_no: ndrEvent.attempt_no,
        attempted_at: ndrEvent.attempted_at,
        payment_mode: ndrEvent.payment_mode,
        cod_amount: ndrEvent.cod_amount,
        customer_name: ndrEvent.customer.name,
        customer_phone: ndrEvent.customer.phone,
        preferred_language: ndrEvent.customer.preferred_language,
        address_line1: ndrEvent.address.line1,
        city: ndrEvent.address.city,
        pincode: ndrEvent.address.pincode,
        items: ndrEvent.items,
        status: "open",
        synced_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: "awb" }
    )
    .select("id, awb")
    .single();

  if (shipErr || !shipment) {
    return NextResponse.json(
      { error: "Failed to store shipment" },
      { status: 500 }
    );
  }

  const language = normalizeLanguage(ndrEvent.customer.preferred_language);
  const encryptedKey = encryptSecret(tmsApiKey);

  // Check if this customer phone has previously opted out under the SAME TMS key.
  // STOP only blocks a phone within the same TMS key/tenant.
  const tmsKeyHash = hashTmsKey(tmsApiKey);
  const { data: priorOptOut } = await supabase
    .from("opt_outs")
    .select("id")
    .eq("phone", ndrEvent.customer.phone)
    .eq("tms_key_hash", tmsKeyHash)
    .maybeSingle();

  const isOptedOut = Boolean(priorOptOut);
  const initialState = isOptedOut
    ? "OPTED_OUT"
    : getInitialStateForReason(ndrEvent.reason_code);
  const initialStatus = isOptedOut ? "opted_out" : "active";
  const openingText = isOptedOut
    ? null
    : getOpeningReply(ndrEvent.reason_code, language, ndrEvent.brand);

  const { data: conversation, error: convErr } = await supabase
    .from("conversations")
    .insert({
      shipment_id: shipment.id,
      awb: ndrEvent.awb,
      language,
      status: initialStatus,
      state: initialState,
      tms_api_key_enc: encryptedKey,
      turn_count: 0,
      is_eval: true,
    })
    .select("id")
    .single();

  if (convErr || !conversation) {
    return NextResponse.json(
      { error: "Failed to create conversation" },
      { status: 500 }
    );
  }

  if (openingText) {
    await Promise.all([
      supabase.from("messages").insert({
        conversation_id: conversation.id,
        sender: "agent",
        body: openingText,
      }),
      supabase.from("timeline_events").insert({
        shipment_id: shipment.id,
        awb: ndrEvent.awb,
        event_type: "opening_message_sent",
        payload: { language, reason_code: ndrEvent.reason_code },
      }),
    ]);
  }

  return NextResponse.json({
    conversation_id: conversation.id,
    messages: openingText ? [{ text: openingText }] : [],
  });
}

export async function handleEvalMessage(
  conversationId: string,
  body: unknown,
  deps: EvalDeps = {}
): Promise<NextResponse> {
  if (!isEvalApiEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const record = body as Record<string, unknown>;
  if ("reason_code" in record) {
    return NextResponse.json(
      { error: "reason_code is not accepted" },
      { status: 400 }
    );
  }

  const text = typeof record.text === "string" ? record.text : "";
  if (!text.trim()) {
    return NextResponse.json({ error: "text is required" }, { status: 400 });
  }

  const supabase = deps.supabase ?? createServerSupabaseClient();
  const nowDate = deps.now ? deps.now() : new Date();
  const nowIso = nowDate.toISOString();
  const lockUntilIso = new Date(nowDate.getTime() + LOCK_TTL_MS).toISOString();

  // Verify conversation exists first
  const { data: existingConv, error: fetchErr } = await supabase
    .from("conversations")
    .select(
      "id, shipment_id, awb, language, status, state, pending_action, pending_payload, tms_api_key_enc, turn_count"
    )
    .eq("id", conversationId)
    .maybeSingle();

  if (fetchErr) {
    return NextResponse.json(
      { error: "Failed to load conversation" },
      { status: 500 }
    );
  }
  if (!existingConv) {
    return NextResponse.json(
      { error: "Conversation not found" },
      { status: 404 }
    );
  }

  // Atomically acquire an expiring lock on the conversation so concurrent requests
  // cannot process overlapping turns or trigger duplicate writes.
  const { data: lockedRows, error: lockErr } = await supabase
    .from("conversations")
    .update({ locked_until: lockUntilIso })
    .eq("id", conversationId)
    .or(`locked_until.is.null,locked_until.lt.${nowIso}`)
    .select("id");

  if (lockErr) {
    return NextResponse.json(
      { error: "Failed to acquire conversation lock" },
      { status: 500 }
    );
  }
  if (!lockedRows || lockedRows.length === 0) {
    return NextResponse.json(
      { error: "Conversation is busy" },
      { status: 409 }
    );
  }

  try {
    const conv = existingConv as ConversationRecord;
    if (!conv.tms_api_key_enc) {
      return NextResponse.json(
        { error: "Conversation has no TMS API key" },
        { status: 500 }
      );
    }

    const tmsApiKey = decryptSecret(conv.tms_api_key_enc);
    const tms = (deps.createTmsClient ?? defaultTmsFactory)(tmsApiKey);

    const { data: shipment, error: shipErr } = await supabase
      .from("shipments")
      .select("id, awb, brand, reason_code, city, customer_phone, preferred_language")
      .eq("id", conv.shipment_id)
      .single();

    if (shipErr || !shipment) {
      return NextResponse.json(
        { error: "Shipment not found" },
        { status: 404 }
      );
    }

    const result = await processCustomerTurn(
      { supabase, tms, now: nowDate },
      conv,
      shipment as ShipmentContext,
      text
    );

    return NextResponse.json({
      messages: result.replies.map((replyText) => ({ text: replyText })),
    });
  } finally {
    // Always release the lock, even if a TMS write or DB operation failed
    await supabase
      .from("conversations")
      .update({ locked_until: null })
      .eq("id", conversationId);
  }
}
