import { NextRequest, NextResponse } from "next/server";
import { processNoReplyReminders } from "@/lib/agent/reminders";
import { getDashboardSession } from "@/lib/auth/dashboard";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function POST(req: NextRequest) {
  const session = await getDashboardSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const remParam = req.nextUrl.searchParams.get("reminderWaitMinutes") ?? req.nextUrl.searchParams.get("minAgeMinutes");
  const hoParam = req.nextUrl.searchParams.get("handoverWaitMinutes");
  const reminderWaitMinutes = remParam !== null ? Number(remParam) : undefined;
  const handoverWaitMinutes = hoParam !== null ? Number(hoParam) : undefined;

  const supabase = createServerSupabaseClient();
  const result = await processNoReplyReminders(supabase, {
    reminderWaitMinutes:
      reminderWaitMinutes !== undefined && Number.isFinite(reminderWaitMinutes)
        ? reminderWaitMinutes
        : undefined,
    handoverWaitMinutes:
      handoverWaitMinutes !== undefined && Number.isFinite(handoverWaitMinutes)
        ? handoverWaitMinutes
        : undefined,
  });

  return NextResponse.json({ ok: true, ...result });
}
