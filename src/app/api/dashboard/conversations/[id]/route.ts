import { NextRequest, NextResponse } from "next/server";
import { getDashboardSession } from "@/lib/auth/dashboard";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getDashboardSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const supabase = createServerSupabaseClient();

  const { data: conversation, error: convErr } = await supabase
    .from("conversations")
    .select(
      "id, shipment_id, awb, language, status, state, taken_over_by, reminder_sent_at, turn_count, created_at, updated_at"
    )
    .eq("id", id)
    .maybeSingle();

  if (convErr || !conversation) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data: shipment } = await supabase
    .from("shipments")
    .select(
      "id, awb, ndr_id, brand, reason_code, courier_remark, attempt_no, attempted_at, payment_mode, cod_amount, city, pincode, status, outcome"
    )
    .eq("id", conversation.shipment_id)
    .maybeSingle();

  const { data: messages } = await supabase
    .from("messages")
    .select("id, sender, body, template_id, created_at")
    .eq("conversation_id", id)
    .order("created_at", { ascending: true });

  const { data: timeline } = await supabase
    .from("timeline_events")
    .select("id, event_type, idempotency_key, payload, created_at")
    .eq("shipment_id", conversation.shipment_id)
    .order("created_at", { ascending: true });

  return NextResponse.json({
    conversation,
    shipment,
    messages: messages ?? [],
    timeline: timeline ?? [],
  });
}
