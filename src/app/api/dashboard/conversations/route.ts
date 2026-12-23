import { NextRequest, NextResponse } from "next/server";
import { getDashboardSession } from "@/lib/auth/dashboard";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  const session = await getDashboardSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = createServerSupabaseClient();
  const statusFilter = req.nextUrl.searchParams.get("status") ?? "all";
  const reasonFilter = req.nextUrl.searchParams.get("reason_code") ?? "all";
  const langFilter = req.nextUrl.searchParams.get("language") ?? "all";
  const search = (req.nextUrl.searchParams.get("search") ?? "").trim().toLowerCase();

  // Fetch conversations joined with shipment metadata (no raw phone/address in list)
  let query = supabase
    .from("conversations")
    .select(
      "id, shipment_id, awb, language, status, state, taken_over_by, reminder_sent_at, turn_count, created_at, updated_at, shipments(brand, reason_code, city, cod_amount, status, outcome)"
    )
    .order("updated_at", { ascending: false })
    .limit(200);

  if (statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }
  if (langFilter !== "all") {
    query = query.eq("language", langFilter);
  }

  const { data: conversations, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Filter by reason_code or search on AWB/brand
  const filtered = (conversations ?? []).filter((c) => {
    const ship = Array.isArray(c.shipments) ? c.shipments[0] : c.shipments;
    if (reasonFilter !== "all" && ship?.reason_code !== reasonFilter) {
      return false;
    }
    if (search) {
      const awbMatch = String(c.awb ?? "").toLowerCase().includes(search);
      const brandMatch = String(ship?.brand ?? "").toLowerCase().includes(search);
      if (!awbMatch && !brandMatch) return false;
    }
    return true;
  });

  // Compute summary metrics across shipments, conversations & messages
  const [{ data: allShipments }, { data: allConvs }, { count: messageCount }] =
    await Promise.all([
      supabase.from("shipments").select("id, status, outcome"),
      supabase
        .from("conversations")
        .select("shipment_id, status, created_at, resolved_at"),
      supabase.from("messages").select("id", { count: "exact", head: true }),
    ]);

  const totalShipments = (allShipments ?? []).length;
  const rescuedCount = (allShipments ?? []).filter(
    (s) => s.status === "rescued"
  ).length;
  const rtoCount = (allShipments ?? []).filter((s) => s.status === "rto").length;

  // Track shipments with a completed TMS booking/outcome so they stay counted
  // as Resolved even if an ops agent later takes over the conversation.
  const bookedShipmentIds = new Set(
    (allShipments ?? [])
      .filter((s) => s.status === "rescued" || s.status === "rto" || Boolean(s.outcome))
      .map((s) => s.id as string)
  );

  const convList = allConvs ?? [];
  const contactedCount = convList.length;
  const resolvedConvs = convList.filter(
    (c) => c.status === "resolved" || bookedShipmentIds.has(c.shipment_id as string)
  );
  const resolvedCount = resolvedConvs.length;
  const handoverCount = convList.filter((c) => c.status === "handover").length;
  const optOutCount = convList.filter((c) => c.status === "opted_out").length;

  const rescuedPct =
    contactedCount > 0
      ? Number(((rescuedCount / contactedCount) * 100).toFixed(1))
      : 0;

  const resolveDurationsMs = resolvedConvs
    .filter((c) => c.created_at && c.resolved_at)
    .map(
      (c) =>
        new Date(c.resolved_at as string).getTime() -
        new Date(c.created_at as string).getTime()
    )
    .filter((ms) => ms >= 0);

  const avgResolveMinutes =
    resolveDurationsMs.length > 0
      ? Number(
          (
            resolveDurationsMs.reduce((a, b) => a + b, 0) /
            resolveDurationsMs.length /
            60_000
          ).toFixed(1)
        )
      : null;

  // Cost assumptions (pilot target: <= INR 10 per rescued shipment)
  const costAssumptions = {
    perMessageInr: 0.35,
    perHandoverInr: 15,
    llmDeterministicNote: "INR 0 for deterministic turns (~INR 0.05 only on LLM fallback)",
  };
  const totalMessages = messageCount ?? 0;
  const totalCostInr =
    totalMessages * costAssumptions.perMessageInr +
    handoverCount * costAssumptions.perHandoverInr;
  const costPerRescuedInr =
    rescuedCount > 0
      ? Number((totalCostInr / rescuedCount).toFixed(2))
      : null;

  return NextResponse.json({
    user: session.name,
    metrics: {
      totalShipments,
      contactedCount,
      resolvedCount,
      rescuedCount,
      rescuedPct,
      avgResolveMinutes,
      costPerRescuedInr,
      costAssumptions,
      rtoCount,
      handoverCount,
      optOutCount,
    },
    conversations: filtered,
  });
}
