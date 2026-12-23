import { NextRequest, NextResponse } from "next/server";
import { diffIstDays, validateReattemptDay } from "@/lib/agent/dates";
import { getBookedSlotTemplate, getInvalidDateTemplate } from "@/lib/agent/templates";
import type { Language } from "@/lib/agent/types";
import { getDashboardSession } from "@/lib/auth/dashboard";
import { decryptSecret, hashTmsKey } from "@/lib/crypto/secrets";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TmsClient } from "@/lib/tms/client";
import { buildIdempotencyKey } from "@/lib/tms/idempotency";
import type { DeliverySlot } from "@/lib/tms/types";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getDashboardSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  let body: { date?: string; slot?: string };
  try {
    body = (await req.json()) as { date?: string; slot?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const date = typeof body.date === "string" ? body.date.trim() : "";
  const slot = typeof body.slot === "string" ? body.slot.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json(
      { error: "date must be YYYY-MM-DD" },
      { status: 400 }
    );
  }
  if (slot !== "morning" && slot !== "afternoon" && slot !== "evening") {
    return NextResponse.json(
      { error: "slot must be morning, afternoon, or evening" },
      { status: 400 }
    );
  }

  const [y, m, d] = date.split("-").map(Number);
  const now = new Date();
  const dayOffset = diffIstDays(now, y, m, d);
  const check = validateReattemptDay(dayOffset, now);
  if (!check.valid) {
    return NextResponse.json(
      { error: getInvalidDateTemplate("en", check.reason, check.validDates) },
      { status: 400 }
    );
  }

  const supabase = createServerSupabaseClient();
  const { data: conv } = await supabase
    .from("conversations")
    .select("id, shipment_id, awb, language, state, tms_api_key_enc")
    .eq("id", id)
    .maybeSingle();

  if (!conv) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  const { data: shipment } = await supabase
    .from("shipments")
    .select("id, awb, customer_phone")
    .eq("id", conv.shipment_id)
    .single();

  if (!shipment) {
    return NextResponse.json({ error: "Shipment not found" }, { status: 404 });
  }

  const apiKey = conv.tms_api_key_enc
    ? decryptSecret(conv.tms_api_key_enc)
    : process.env.TMS_API_KEY?.trim() ?? "";

  if (!apiKey) {
    return NextResponse.json(
      { error: "TMS_API_KEY is not configured" },
      { status: 500 }
    );
  }

  // Respect STOP within this TMS key
  const tmsKeyHash = hashTmsKey(apiKey);
  const { data: optOut } = await supabase
    .from("opt_outs")
    .select("id")
    .eq("phone", shipment.customer_phone)
    .eq("tms_key_hash", tmsKeyHash)
    .maybeSingle();

  if (conv.state === "OPTED_OUT" || optOut) {
    return NextResponse.json(
      { error: "Customer opted out (STOP); cannot book or message" },
      { status: 409 }
    );
  }

  const payload = { date, slot: slot as DeliverySlot };
  const idempotencyKey = buildIdempotencyKey(shipment.awb, "reattempt", payload);

  // Per-write dedupe: prevent duplicate TMS booking for identical (date, slot)
  const { data: existingWrite } = await supabase
    .from("timeline_events")
    .select("id")
    .eq("shipment_id", shipment.id)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingWrite) {
    return NextResponse.json(
      { error: "This exact date and slot is already booked" },
      { status: 409 }
    );
  }

  const tms = new TmsClient({ apiKey, baseUrl: process.env.TMS_BASE_URL });
  const writeResult = await tms.scheduleReattempt(shipment.awb, payload);

  const lang = (conv.language as Language) ?? "en";
  const confirmationText = getBookedSlotTemplate(lang, date, slot);
  const nowIso = new Date().toISOString();

  await Promise.all([
    supabase.from("timeline_events").insert({
      shipment_id: shipment.id,
      awb: shipment.awb,
      event_type: "tms_reattempt",
      idempotency_key: writeResult.idempotencyKey,
      payload: {
        ...payload,
        result: "success",
        reconciled: writeResult.reconciled,
        booked_by: session.name,
      },
      tms_response: writeResult.data as Record<string, unknown>,
    }),
    supabase
      .from("shipments")
      .update({ status: "rescued", outcome: "reattempt", updated_at: nowIso })
      .eq("id", shipment.id),
    supabase
      .from("conversations")
      .update({
        status: "resolved",
        state: "RESOLVED",
        resolved_at: nowIso,
        updated_at: nowIso,
      })
      .eq("id", conv.id),
    supabase.from("messages").insert({
      conversation_id: conv.id,
      sender: "ops",
      body: confirmationText,
    }),
  ]);

  return NextResponse.json({
    ok: true,
    date,
    slot,
    confirmation: confirmationText,
  });
}
