import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { processNoReplyReminders } from "@/lib/agent/reminders";
import { createServerSupabaseClient } from "@/lib/supabase/server";

function isCronAuthorized(req: NextRequest, expectedSecret: string): boolean {
  const auth = req.headers.get("authorization") ?? "";
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const a = Buffer.from(m[1].trim(), "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const cronSecret = process.env.SYNC_CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json(
      { error: "SYNC_CRON_SECRET is not configured" },
      { status: 500 }
    );
  }
  if (!isCronAuthorized(req, cronSecret)) {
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

export { POST as GET };
