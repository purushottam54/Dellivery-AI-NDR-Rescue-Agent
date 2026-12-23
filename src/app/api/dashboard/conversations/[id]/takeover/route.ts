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

  await supabase.from("timeline_events").insert({
    shipment_id: conv.shipment_id,
    awb: conv.awb,
    event_type: "ops_takeover",
    payload: { agent: session.name },
  });

  return NextResponse.json({ ok: true, conversation: conv });
}
