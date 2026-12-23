import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { normalizeLanguage } from "@/lib/agent/parsers";
import { processNoReplyReminders } from "@/lib/agent/reminders";
import {
  getInitialStateForReason,
  getOpeningReply,
} from "@/lib/agent/state-machine";
import { encryptSecret, hashTmsKey } from "@/lib/crypto/secrets";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TmsApiError, TmsClient } from "@/lib/tms/client";
import type { NdrEvent } from "@/lib/tms/types";

function isAuthorized(req: NextRequest, expectedSecret: string): boolean {
  const authHeader = req.headers.get("authorization") ?? "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const provided = Buffer.from(match[1].trim(), "utf8");
  const expected = Buffer.from(expectedSecret, "utf8");
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

function toShipmentRow(event: NdrEvent, syncedAt: string) {
  return {
    awb: event.awb,
    ndr_id: event.ndr_id,
    brand: event.brand,
    reason_code: event.reason_code,
    courier_remark: event.courier_remark,
    attempt_no: event.attempt_no,
    attempted_at: event.attempted_at,
    payment_mode: event.payment_mode,
    cod_amount: event.cod_amount,
    customer_name: event.customer.name,
    customer_phone: event.customer.phone,
    preferred_language: event.customer.preferred_language,
    address_line1: event.address.line1,
    city: event.address.city,
    pincode: event.address.pincode,
    items: event.items,
    status: "open",
    synced_at: syncedAt,
    updated_at: syncedAt,
  };
}

export async function POST(req: NextRequest) {
  const cronSecret = process.env.SYNC_CRON_SECRET?.trim();
  if (!cronSecret) {
    return NextResponse.json(
      { error: "SYNC_CRON_SECRET is not configured" },
      { status: 500 }
    );
  }

  if (!isAuthorized(req, cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const tmsApiKey = process.env.TMS_API_KEY?.trim();
  if (!tmsApiKey) {
    return NextResponse.json(
      { error: "TMS_API_KEY is not configured" },
      { status: 500 }
    );
  }

  const pagesParam = req.nextUrl.searchParams.get("pages");
  const defaultPages = Number(process.env.SYNC_PAGES_PER_RUN ?? "3");
  const requestedPages = pagesParam ? Number(pagesParam) : defaultPages;
  const maxPages = Math.min(
    10,
    Math.max(1, Number.isFinite(requestedPages) ? Math.floor(requestedPages) : 3)
  );

  const supabase = createServerSupabaseClient();
  const tms = new TmsClient({
    apiKey: tmsApiKey,
    baseUrl: process.env.TMS_BASE_URL,
  });

  // Read resumable cursor
  const { data: syncState, error: stateReadErr } = await supabase
    .from("sync_state")
    .select("id, next_page, total_synced")
    .eq("id", "ndr_open")
    .maybeSingle();

  if (stateReadErr) {
    console.error("[sync] failed to read sync_state:", stateReadErr.message);
    return NextResponse.json(
      { error: "Failed to read sync state" },
      { status: 500 }
    );
  }

  const startPage = syncState?.next_page ?? 1;
  const previousTotal = syncState?.total_synced ?? 0;

  try {
    const result = await tms.fetchNdrPages({
      status: "open",
      startPage,
      perPage: 50,
      maxPages,
    });

    const nowIso = new Date().toISOString();

    let chatsStarted = 0;

    if (result.events.length > 0) {
      // Deduplicate by awb within the batch before upserting
      const byAwb = new Map<string, ReturnType<typeof toShipmentRow>>();
      for (const ev of result.events) {
        byAwb.set(ev.awb, toShipmentRow(ev, nowIso));
      }

      const rows = Array.from(byAwb.values());
      const { data: upsertedShipments, error: upsertErr } = await supabase
        .from("shipments")
        .upsert(rows, { onConflict: "awb" })
        .select("id, awb, brand, reason_code, customer_phone, preferred_language");

      if (upsertErr) {
        console.error("[sync] failed to upsert shipments:", upsertErr.message);
        return NextResponse.json(
          { error: "Failed to persist synced shipments" },
          { status: 500 }
        );
      }

      // Auto-start a chat for newly synced NDRs that don't have a conversation yet
      const shipIds = (upsertedShipments ?? []).map((s) => s.id as string);
      const phones = (upsertedShipments ?? []).map((s) => s.customer_phone as string);

      const tmsKeyHash = hashTmsKey(tmsApiKey);
      const [{ data: existingConvs }, { data: optOutRows }] = await Promise.all([
        supabase.from("conversations").select("shipment_id").in("shipment_id", shipIds),
        supabase
          .from("opt_outs")
          .select("phone")
          .eq("tms_key_hash", tmsKeyHash)
          .in("phone", phones),
      ]);

      const hasConv = new Set((existingConvs ?? []).map((c) => c.shipment_id as string));
      const optedOutPhones = new Set((optOutRows ?? []).map((o) => o.phone as string));
      const encryptedKey = process.env.ENCRYPTION_KEY?.trim()
        ? encryptSecret(tmsApiKey)
        : null;

      const toInsertConvs: Array<{
        shipment_id: string;
        awb: string;
        language: string;
        status: string;
        state: string;
        tms_api_key_enc: string | null;
        turn_count: number;
        is_eval: boolean;
        _openingText: string;
        _reasonCode: string;
      }> = [];

      for (const s of upsertedShipments ?? []) {
        if (hasConv.has(s.id as string) || optedOutPhones.has(s.customer_phone as string)) {
          continue;
        }
        const language = normalizeLanguage(s.preferred_language as string | null);
        const initialState = getInitialStateForReason(s.reason_code as string);
        const openingText = getOpeningReply(
          s.reason_code as string,
          language,
          s.brand as string
        );

        toInsertConvs.push({
          shipment_id: s.id as string,
          awb: s.awb as string,
          language,
          status: "active",
          state: initialState,
          tms_api_key_enc: encryptedKey,
          turn_count: 0,
          is_eval: false,
          _openingText: openingText,
          _reasonCode: s.reason_code as string,
        });
      }

      if (toInsertConvs.length > 0) {
        const { data: createdConvs } = await supabase
          .from("conversations")
          .insert(
            toInsertConvs.map(({ _openingText: _, _reasonCode: __, ...row }) => row)
          )
          .select("id, shipment_id, awb, language");

        if (createdConvs && createdConvs.length > 0) {
          const metaByShipment = new Map(
            toInsertConvs.map((c) => [c.shipment_id, c])
          );
          const msgRows = createdConvs.map((c) => ({
            conversation_id: c.id,
            sender: "agent",
            body: metaByShipment.get(c.shipment_id as string)?._openingText ?? "",
          }));
          const tlRows = createdConvs.map((c) => ({
            shipment_id: c.shipment_id,
            awb: c.awb,
            event_type: "opening_message_sent",
            payload: {
              language: c.language,
              reason_code: metaByShipment.get(c.shipment_id as string)?._reasonCode,
              source: "auto_sync",
            },
          }));
          await Promise.all([
            supabase.from("messages").insert(msgRows),
            supabase.from("timeline_events").insert(tlRows),
          ]);
          chatsStarted = createdConvs.length;
        }
      }
    }

    // Automatically process due no-reply reminders on each sync run
    const reminders = await processNoReplyReminders(supabase, { minAgeMinutes: 30 });

    const nextPageToSave = result.nextPage ?? 1;
    const newTotalSynced = previousTotal + result.events.length;

    const { error: stateWriteErr } = await supabase.from("sync_state").upsert(
      {
        id: "ndr_open",
        ndr_status: "open",
        next_page: nextPageToSave,
        last_run_at: nowIso,
        total_synced: newTotalSynced,
        updated_at: nowIso,
      },
      { onConflict: "id" }
    );

    if (stateWriteErr) {
      console.error("[sync] failed to update sync_state:", stateWriteErr.message);
      return NextResponse.json(
        { error: "Failed to update sync state" },
        { status: 500 }
      );
    }

    // Safe operational log only (no PII)
    console.info(
      `[sync] startPage=${startPage} pagesFetched=${result.pagesFetched} events=${result.events.length} chatsStarted=${chatsStarted} remindersSent=${reminders.remindersSent} nextPage=${nextPageToSave} done=${result.done}`
    );

    return NextResponse.json({
      ok: true,
      startPage,
      pagesFetched: result.pagesFetched,
      eventsSynced: result.events.length,
      chatsStarted,
      reminders,
      nextPage: nextPageToSave,
      done: result.done,
    });
  } catch (err) {
    if (err instanceof TmsApiError) {
      console.error(`[sync] TMS error status=${err.status}: ${err.message}`);
      return NextResponse.json(
        { error: "TMS sync failed", status: err.status },
        { status: err.status >= 500 ? 502 : err.status }
      );
    }
    console.error("[sync] unexpected error:", err instanceof Error ? err.message : "unknown");
    return NextResponse.json(
      { error: "Unexpected sync error" },
      { status: 500 }
    );
  }
}

// Allow Vercel Cron (which sends GET) to trigger the same authenticated sync
export { POST as GET };
