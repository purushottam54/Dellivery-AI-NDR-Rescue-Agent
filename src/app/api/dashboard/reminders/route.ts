import { NextRequest, NextResponse } from "next/server";
import { processNoReplyReminders } from "@/lib/agent/reminders";
import { getDashboardSession } from "@/lib/auth/dashboard";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  const session = await getDashboardSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const minAgeParam = req.nextUrl.searchParams.get("minAgeMinutes");
  const minAgeMinutes = minAgeParam !== null ? Number(minAgeParam) : 30;

  const supabase = createServerSupabaseClient();
  const result = await processNoReplyReminders(supabase, {
    minAgeMinutes: Number.isFinite(minAgeMinutes) ? minAgeMinutes : 30,
  });

  return NextResponse.json({ ok: true, ...result });
}
