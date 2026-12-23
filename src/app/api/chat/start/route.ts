import { NextRequest, NextResponse } from "next/server";
import { normalizeLanguage } from "@/lib/agent/parsers";
import {
  getInitialStateForReason,
  getOpeningReply,
} from "@/lib/agent/state-machine";
import { encryptSecret, hashTmsKey } from "@/lib/crypto/secrets";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TmsClient } from "@/lib/tms/client";

export async function GET() {
  // Return a safe list of recent open AWBs (no phone/address) so users can test /chat easily
  const supabase = createServerSupabaseClient();
  const { data } = await supabase
    .from("shipments")
    .select("awb, brand, reason_code, preferred_language")
    .eq("status", "open")
    .order("synced_at", { ascending: false })
    .limit(10);

  return NextResponse.json({ shipments: data ?? [] });
}

export async function POST(req: NextRequest) {
  let body: { awb?: string; language?: string };
  try {
    body = (await req.json()) as { awb?: string; language?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const awb = typeof body.awb === "string" ? body.awb.trim() : "";
  if (!awb) {
    return NextResponse.json({ error: "awb is required" }, { status: 400 });
  }

  const tmsApiKey = process.env.TMS_API_KEY?.trim();
  if (!tmsApiKey) {
    return NextResponse.json(
      { error: "TMS_API_KEY is not configured" },
      { status: 500 }
    );
  }

  const supabase = createServerSupabaseClient();

  // Look up shipment in DB first, or fetch from TMS if not yet synced
  let { data: shipment } = await supabase
    .from("shipments")
    .select("id, awb, brand, reason_code, customer_phone, preferred_language")
    .eq("awb", awb)
    .maybeSingle();

  if (!shipment) {
    const tms = new TmsClient({
      apiKey: tmsApiKey,
      baseUrl: process.env.TMS_BASE_URL,
    });
    const res = await tms.listNdrs({ awb });
    const ndr = res.events[0];
    if (!ndr) {
      return NextResponse.json(
        { error: "Shipment NDR not found for this AWB" },
        { status: 404 }
      );
    }
    const nowIso = new Date().toISOString();
    const { data: upserted, error: upErr } = await supabase
      .from("shipments")
      .upsert(
        {
          awb: ndr.awb,
          ndr_id: ndr.ndr_id,
          brand: ndr.brand,
          reason_code: ndr.reason_code,
          courier_remark: ndr.courier_remark,
          attempt_no: ndr.attempt_no,
          attempted_at: ndr.attempted_at,
          payment_mode: ndr.payment_mode,
          cod_amount: ndr.cod_amount,
          customer_name: ndr.customer.name,
          customer_phone: ndr.customer.phone,
          preferred_language: ndr.customer.preferred_language,
          address_line1: ndr.address.line1,
          city: ndr.address.city,
          pincode: ndr.address.pincode,
          items: ndr.items,
          status: "open",
          synced_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: "awb" }
      )
      .select("id, awb, brand, reason_code, customer_phone, preferred_language")
      .single();
    if (upErr || !upserted) {
      return NextResponse.json(
        { error: "Failed to save shipment" },
        { status: 500 }
      );
    }
    shipment = upserted;
  }

  // Resume existing non-eval conversation if one already exists for this AWB
  const { data: existingConv } = await supabase
    .from("conversations")
    .select("id, awb, status, state")
    .eq("shipment_id", shipment.id)
    .eq("is_eval", false)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingConv) {
    const { data: msgs } = await supabase
      .from("messages")
      .select("id, sender, body, created_at")
      .eq("conversation_id", existingConv.id)
      .order("created_at", { ascending: true });
    return NextResponse.json({
      conversation_id: existingConv.id,
      awb: shipment.awb,
      brand: shipment.brand,
      messages: msgs ?? [],
    });
  }

  // Enforce STOP within the same TMS key
  const { data: priorOptOut } = await supabase
    .from("opt_outs")
    .select("id")
    .eq("phone", shipment.customer_phone)
    .eq("tms_key_hash", hashTmsKey(tmsApiKey))
    .maybeSingle();

  const language = normalizeLanguage(
    body.language ?? shipment.preferred_language
  );
  const isOptedOut = Boolean(priorOptOut);
  const initialState = isOptedOut
    ? "OPTED_OUT"
    : getInitialStateForReason(shipment.reason_code);
  const openingText = isOptedOut
    ? null
    : getOpeningReply(shipment.reason_code, language, shipment.brand);

  const encryptedKey = process.env.ENCRYPTION_KEY?.trim()
    ? encryptSecret(tmsApiKey)
    : null;

  const { data: conv, error: convErr } = await supabase
    .from("conversations")
    .insert({
      shipment_id: shipment.id,
      awb: shipment.awb,
      language,
      status: isOptedOut ? "opted_out" : "active",
      state: initialState,
      tms_api_key_enc: encryptedKey,
      turn_count: 0,
      is_eval: false,
    })
    .select("id")
    .single();

  if (convErr || !conv) {
    return NextResponse.json(
      { error: "Failed to start conversation" },
      { status: 500 }
    );
  }

  if (openingText) {
    await Promise.all([
      supabase.from("messages").insert({
        conversation_id: conv.id,
        sender: "agent",
        body: openingText,
      }),
      supabase.from("timeline_events").insert({
        shipment_id: shipment.id,
        awb: shipment.awb,
        event_type: "opening_message_sent",
        payload: { language, reason_code: shipment.reason_code },
      }),
    ]);
  }

  const { data: msgs } = await supabase
    .from("messages")
    .select("id, sender, body, created_at")
    .eq("conversation_id", conv.id)
    .order("created_at", { ascending: true });

  return NextResponse.json({
    conversation_id: conv.id,
    awb: shipment.awb,
    brand: shipment.brand,
    messages: msgs ?? [],
  });
}
