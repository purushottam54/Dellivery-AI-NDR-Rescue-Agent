import { NextRequest, NextResponse } from "next/server";
import { getDashboardSession } from "@/lib/auth/dashboard";
import { decryptSecret, hashTmsKey } from "@/lib/crypto/secrets";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getDashboardSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  let body: { text?: string };
  try {
    body = (await req.json()) as { text?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) {
    return NextResponse.json({ error: "text is required" }, { status: 400 });
  }

  const supabase = createServerSupabaseClient();
  const { data: conv } = await supabase
    .from("conversations")
    .select("id, shipment_id, awb, state, tms_api_key_enc")
    .eq("id", id)
    .maybeSingle();

  if (!conv) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Never allow messaging an opted-out customer
  if (conv.state === "OPTED_OUT") {
    return NextResponse.json(
      { error: "Customer has opted out (STOP); cannot send message" },
      { status: 409 }
    );
  }
  const { data: shipment } = await supabase
    .from("shipments")
    .select("customer_phone")
    .eq("id", conv.shipment_id)
    .maybeSingle();
  if (shipment?.customer_phone) {
    const rawKey = conv.tms_api_key_enc
      ? decryptSecret(conv.tms_api_key_enc)
      : process.env.TMS_API_KEY?.trim() ?? "";
    const optQuery = supabase
      .from("opt_outs")
      .select("id")
      .eq("phone", shipment.customer_phone);
    const { data: optOut } = rawKey
      ? await optQuery.eq("tms_key_hash", hashTmsKey(rawKey)).maybeSingle()
      : await optQuery.maybeSingle();
    if (optOut) {
      return NextResponse.json(
        { error: "Customer phone is in opt_outs; cannot send message" },
        { status: 409 }
      );
    }
  }

  const { data: msg, error: insertErr } = await supabase
    .from("messages")
    .insert({
      conversation_id: id,
      sender: "ops",
      body: text,
    })
    .select("id, sender, body, created_at")
    .single();

  if (insertErr) {
    return NextResponse.json({ error: insertErr.message }, { status: 500 });
  }

  await Promise.all([
    supabase
      .from("conversations")
      .update({
        taken_over_by: session.name,
        status: "handover",
        state: "HANDOVER",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id),
    supabase.from("timeline_events").insert({
      shipment_id: conv.shipment_id,
      awb: conv.awb,
      event_type: "ops_reply_sent",
      payload: { agent: session.name },
    }),
  ]);

  return NextResponse.json({ ok: true, message: msg });
}
