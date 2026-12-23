import { NextRequest, NextResponse } from "next/server";
import { getInitialStateForReason } from "@/lib/agent/state-machine";
import { getDashboardSession } from "@/lib/auth/dashboard";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getDashboardSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await context.params;
  const supabase = createServerSupabaseClient();

  const { data: conv } = await supabase
    .from("conversations")
    .select("id, shipment_id, awb, state")
    .eq("id", id)
    .maybeSingle();

  if (!conv) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  const { data: shipment } = await supabase
    .from("shipments")
    .select("reason_code, status")
    .eq("id", conv.shipment_id)
    .maybeSingle();

  const alreadyDone =
    shipment?.status === "rescued" || shipment?.status === "rto";
  const nextState = alreadyDone
    ? "RESOLVED"
    : getInitialStateForReason(shipment?.reason_code ?? "CUSTOMER_NOT_REACHABLE");
  const nextStatus = alreadyDone ? "resolved" : "active";

  const { data: updated, error } = await supabase
    .from("conversations")
    .update({
      taken_over_by: null,
      state: nextState,
      status: nextStatus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("id, status, state, taken_over_by")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await supabase.from("timeline_events").insert({
    shipment_id: conv.shipment_id,
    awb: conv.awb,
    event_type: "returned_to_bot",
    payload: { agent: session.name },
  });

  return NextResponse.json({ ok: true, conversation: updated });
}
