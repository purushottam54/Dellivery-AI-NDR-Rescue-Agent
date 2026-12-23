import { NextRequest, NextResponse } from "next/server";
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

  const { data: existing } = await supabase
    .from("conversations")
    .select("id, taken_over_by")
    .eq("id", id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  const { data: conv, error } = await supabase
    .from("conversations")
    .update({
      taken_over_by: session.name,
      status: "handover",
      state: "HANDOVER",
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("id, shipment_id, awb, status, state, taken_over_by")
    .maybeSingle();

  if (error || !conv) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }

  // Log takeover only once (when transitioning from no owner to taken over)
  if (!existing.taken_over_by) {
    await supabase.from("timeline_events").insert({
      shipment_id: conv.shipment_id,
      awb: conv.awb,
      event_type: "ops_takeover",
      payload: { agent: session.name },
    });
  }

  return NextResponse.json({ ok: true, conversation: conv });
}
