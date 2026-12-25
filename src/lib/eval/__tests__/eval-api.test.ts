import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";
import {
  handleCreateEvalConversation,
  handleEvalMessage,
} from "../handlers";
import { TmsClient } from "@/lib/tms/client";
import type { NdrEvent } from "@/lib/tms/types";

type Row = Record<string, unknown>;

/**
 * Minimal in-memory Supabase query builder for E2E handler tests.
 */
function createInMemorySupabase() {
  const tables: Record<string, Row[]> = {
    shipments: [],
    conversations: [],
    messages: [],
    timeline_events: [],
    opt_outs: [],
  };

  function makeQuery(table: string) {
    let filters: Array<(row: Row) => boolean> = [];
    let pendingOp: "select" | "insert" | "upsert" | "update" = "select";
    let opPayload: Row | Row[] | null = null;
    let onConflictCols: string[] = [];

    const applyFilters = (rows: Row[]) =>
      rows.filter((r) => filters.every((fn) => fn(r)));

    const execute = async (): Promise<{ data: unknown; error: null }> => {
      const store = tables[table];
      if (pendingOp === "select") {
        return { data: applyFilters(store).map((r) => ({ ...r })), error: null };
      }

      if (pendingOp === "insert") {
        const items = Array.isArray(opPayload) ? opPayload : [opPayload!];
        const inserted = items.map((item) => {
          const row = { id: randomUUID(), created_at: new Date().toISOString(), ...item };
          store.push(row);
          return { ...row };
        });
        return { data: inserted, error: null };
      }

      if (pendingOp === "upsert") {
        const items = Array.isArray(opPayload) ? opPayload : [opPayload!];
        const out: Row[] = [];
        for (const item of items) {
          const existingIdx = store.findIndex((r) =>
            onConflictCols.every((col) => r[col] === item[col])
          );
          if (existingIdx >= 0) {
            store[existingIdx] = { ...store[existingIdx], ...item };
            out.push({ ...store[existingIdx] });
          } else {
            const row = { id: randomUUID(), created_at: new Date().toISOString(), ...item };
            store.push(row);
            out.push({ ...row });
          }
        }
        return { data: out, error: null };
      }

      if (pendingOp === "update") {
        const updated: Row[] = [];
        for (let i = 0; i < store.length; i++) {
          if (filters.every((fn) => fn(store[i]))) {
            store[i] = { ...store[i], ...(opPayload as Row) };
            updated.push({ ...store[i] });
          }
        }
        return { data: updated, error: null };
      }

      return { data: [], error: null };
    };

    const builder = {
      select(_cols?: string) {
        return builder;
      },
      insert(payload: Row | Row[]) {
        pendingOp = "insert";
        opPayload = payload;
        return builder;
      },
      upsert(payload: Row | Row[], opts?: { onConflict?: string }) {
        pendingOp = "upsert";
        opPayload = payload;
        onConflictCols = (opts?.onConflict ?? "id")
          .split(",")
          .map((s) => s.trim());
        return builder;
      },
      update(payload: Row) {
        pendingOp = "update";
        opPayload = payload;
        return builder;
      },
      eq(col: string, val: unknown) {
        filters.push((r) => r[col] === val);
        return builder;
      },
      or(expr: string) {
        // Supports "locked_until.is.null,locked_until.lt.<iso>"
        const parts = expr.split(",");
        filters.push((r) =>
          parts.some((p) => {
            if (p === "locked_until.is.null") {
              return r.locked_until === null || r.locked_until === undefined;
            }
            if (p.startsWith("locked_until.lt.")) {
              const iso = p.slice("locked_until.lt.".length);
              return typeof r.locked_until === "string" && r.locked_until < iso;
            }
            return false;
          })
        );
        return builder;
      },
      async maybeSingle() {
        const res = await execute();
        const arr = res.data as Row[];
        return { data: arr[0] ?? null, error: null };
      },
      async single() {
        const res = await execute();
        const arr = res.data as Row[];
        return { data: arr[0] ?? null, error: null };
      },
      then<TResult1 = { data: unknown; error: null }>(
        onfulfilled?: ((value: { data: unknown; error: null }) => TResult1 | PromiseLike<TResult1>) | null
      ) {
        return execute().then(onfulfilled);
      },
    };

    return builder;
  }

  return {
    client: {
      from: (table: string) => makeQuery(table),
    } as unknown as SupabaseClient,
    tables,
  };
}

function makeNdr(overrides: Partial<NdrEvent> = {}): NdrEvent {
  return {
    ndr_id: "NDR001",
    awb: "DLV_TEST_1",
    brand: "Bewakoof",
    reason_code: "CUSTOMER_NOT_REACHABLE",
    courier_remark: "Phone off",
    attempt_no: 1,
    attempted_at: "2026-12-23T08:00:00.000Z",
    payment_mode: "COD",
    cod_amount: 499,
    customer: {
      name: "Test Customer",
      phone: "9876543210",
      preferred_language: "en",
    },
    address: {
      line1: "12 MG Road",
      city: "Bengaluru",
      pincode: "560038",
    },
    items: [{ sku: "SKU1", name: "T-Shirt", qty: 1 }],
    ...overrides,
  };
}

function jsonResp(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Eval API E2E", () => {
  beforeEach(() => {
    process.env.EVAL_API_ENABLED = "true";
    process.env.ENCRYPTION_KEY =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  });

  it("gates endpoints by EVAL_API_ENABLED and rejects disallowed fields like reason_code", async () => {
    process.env.EVAL_API_ENABLED = "false";
    const db = createInMemorySupabase();
    const resDisabled = await handleCreateEvalConversation(
      { awb: "DLV_TEST_1", tms_api_key: "key-1" },
      { supabase: db.client }
    );
    expect(resDisabled.status).toBe(404);

    process.env.EVAL_API_ENABLED = "true";
    const resBad = await handleCreateEvalConversation(
      { awb: "DLV_TEST_1", tms_api_key: "key-1", reason_code: "ADDRESS_ISSUE" },
      { supabase: db.client }
    );
    expect(resBad.status).toBe(400);
  });

  it("encrypts tms_api_key and completes English address flow with 5-digit pincode rejection", async () => {
    const db = createInMemorySupabase();
    const tmsCalls: string[] = [];
    const ndr = makeNdr({
      awb: "DLV_ADDR_1",
      reason_code: "ADDRESS_ISSUE",
      customer: { name: "A", phone: "9876543210", preferred_language: "en" },
    });

    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        fetchImpl: async (url, init) => {
          tmsCalls.push(`${init?.method ?? "GET"} ${String(url)}`);
          if (String(url).includes("/v1/ndr?awb=")) {
            return jsonResp({ events: [ndr], next_page: null });
          }
          if (String(url).endsWith("/v1/pincodes/560038")) {
            return jsonResp({ pincode: "560038", valid: true, serviceable: true });
          }
          if (String(url).endsWith("/address")) {
            return jsonResp({ ok: true });
          }
          return jsonResp({}, 404);
        },
      });

    const startRes = await handleCreateEvalConversation(
      { awb: "DLV_ADDR_1", tms_api_key: "secret-tenant-key" },
      { supabase: db.client, createTmsClient: createTms }
    );
    expect(startRes.status).toBe(200);
    const startJson = (await startRes.json()) as {
      conversation_id: string;
      messages: Array<{ text: string }>;
    };
    expect(startJson.messages).toHaveLength(1);

    // Stored key must be encrypted, never plaintext
    expect(db.tables.conversations[0].tms_api_key_enc).not.toBe(
      "secret-tenant-key"
    );

    // Turn 1: invalid 5-digit pincode
    const t1 = await handleEvalMessage(
      startJson.conversation_id,
      { text: "House 14, 2nd Cross, near SBI ATM, 56003" },
      { supabase: db.client, createTmsClient: createTms }
    );
    const t1Json = (await t1.json()) as { messages: Array<{ text: string }> };
    expect(t1Json.messages[0].text.toLowerCase()).toContain("6-digit");

    // Turn 2: valid 6-digit pincode
    const t2 = await handleEvalMessage(
      startJson.conversation_id,
      { text: "Sorry, 560038" },
      { supabase: db.client, createTmsClient: createTms }
    );
    const t2Json = (await t2.json()) as { messages: Array<{ text: string }> };
    expect(t2Json.messages[0].text).toContain("House 14, 2nd Cross");
    expect(t2Json.messages[0].text).toContain("SBI ATM");
    expect(t2Json.messages[0].text).toContain("560038");

    // Turn 3: confirm
    const t3 = await handleEvalMessage(
      startJson.conversation_id,
      { text: "Yes, correct" },
      { supabase: db.client, createTmsClient: createTms }
    );
    const t3Json = (await t3.json()) as { messages: Array<{ text: string }> };
    expect(t3Json.messages[0].text).toContain("Done!");
    expect(
      tmsCalls.filter((c) => c.startsWith("POST") && c.endsWith("/address"))
    ).toHaveLength(1);
  });

  it("handles Hinglish slot, Hindi prepaid, and Tamil 'never ordered' confirm-once RTO", async () => {
    const db = createInMemorySupabase();
    const fixedNow = () => new Date("2026-12-23T06:00:00.000Z"); // Wed IST
    const writes: string[] = [];

    const ndrs: Record<string, NdrEvent> = {
      DLV_HI_1: makeNdr({
        awb: "DLV_HI_1",
        ndr_id: "NDR_HI_1",
        reason_code: "COD_NOT_READY",
        customer: { name: "B", phone: "9876543211", preferred_language: "hi" },
      }),
      DLV_TA_1: makeNdr({
        awb: "DLV_TA_1",
        ndr_id: "NDR_TA_1",
        reason_code: "CUSTOMER_REFUSED",
        customer: { name: "C", phone: "9876543212", preferred_language: "ta" },
      }),
    };

    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("/v1/ndr?awb=")) {
            const awb = new URL(u).searchParams.get("awb")!;
            return jsonResp({ events: [ndrs[awb]], next_page: null });
          }
          if (init?.method === "POST") {
            writes.push(u);
            return jsonResp({ ok: true });
          }
          return jsonResp({}, 404);
        },
      });

    // Hindi prepaid
    const hiStart = await (
      await handleCreateEvalConversation(
        { awb: "DLV_HI_1", tms_api_key: "k-hi" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    await handleEvalMessage(
      hiStart.conversation_id,
      { text: "नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );
    const hiDone = await (
      await handleEvalMessage(
        hiStart.conversation_id,
        { text: "हाँ, सही है" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(hiDone.messages[0].text).toContain("प्रीपेड");

    // Tamil "I never ordered this" -> confirm once -> RTO
    const taStart = await (
      await handleCreateEvalConversation(
        { awb: "DLV_TA_1", tms_api_key: "k-ta" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    const taAsk = await (
      await handleEvalMessage(
        taStart.conversation_id,
        { text: "நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்." },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(taAsk.messages[0].text).toContain("RTO");
    expect(writes.filter((w) => w.endsWith("/rto"))).toHaveLength(0);

    const taDone = await (
      await handleEvalMessage(
        taStart.conversation_id,
        { text: "ஆம், சரி" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(taDone.messages[0].text).toContain("RTO");
    expect(writes.filter((w) => w.endsWith("/rto"))).toHaveLength(1);
  });

  it("prevents duplicate writes on double 'yes' and concurrent requests, reconciles lost responses, and supports STOP after RESOLVED", async () => {
    const db = createInMemorySupabase();
    const fixedNow = () => new Date("2026-12-23T06:00:00.000Z"); // Wed IST
    const ndr = makeNdr({
      awb: "DLV_DUP_1",
      reason_code: "CUSTOMER_NOT_REACHABLE",
      customer: { name: "D", phone: "9876543213", preferred_language: "en" },
    });

    let reattemptPosts = 0;
    let optOutPosts = 0;

    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        maxRetries: 1,
        baseBackoffMs: 1,
        maxTotalWaitMs: 100,
        sleepImpl: async () => {},
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("/v1/ndr?awb=")) {
            return jsonResp({ events: [ndr], next_page: null });
          }
          if (u.endsWith("/reattempt") && init?.method === "POST") {
            reattemptPosts += 1;
            // Simulate lost response after server processed write
            return jsonResp({ error: "timeout" }, 504);
          }
          if (u.endsWith("/v1/shipments/DLV_DUP_1")) {
            return jsonResp({
              awb: "DLV_DUP_1",
              status: "reattempt_scheduled",
              timeline: [
                {
                  event: "reattempt_scheduled",
                  date: "2026-12-24",
                  slot: "morning",
                },
              ],
            });
          }
          if (u.endsWith("/opt-out") && init?.method === "POST") {
            optOutPosts += 1;
            return jsonResp({ ok: true });
          }
          return jsonResp({}, 404);
        },
      });

    const start = await (
      await handleCreateEvalConversation(
        { awb: "DLV_DUP_1", tms_api_key: "k-dup" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();

    await handleEvalMessage(
      start.conversation_id,
      { text: "Deliver tomorrow morning please" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );

    // Concurrent "Yes" requests: one succeeds (and reconciles lost 504), the other gets 409
    const [r1, r2] = await Promise.all([
      handleEvalMessage(
        start.conversation_id,
        { text: "Yes" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      ),
      handleEvalMessage(
        start.conversation_id,
        { text: "Yes" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);
    const postsAfterConcurrent = reattemptPosts;

    // Customer says "Yes" a second time sequentially -> no extra TMS write
    const r3 = await handleEvalMessage(
      start.conversation_id,
      { text: "Yes" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );
    expect(r3.status).toBe(200);
    expect(reattemptPosts).toBe(postsAfterConcurrent);

    // STOP still works even after RESOLVED!
    const stopRes = await handleEvalMessage(
      start.conversation_id,
      { text: "STOP" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );
    const stopJson = (await stopRes.json()) as { messages: Array<{ text: string }> };
    expect(optOutPosts).toBe(1);
    expect(stopJson.messages).toHaveLength(1);

    // After STOP, send nothing more
    const afterStopRes = await handleEvalMessage(
      start.conversation_id,
      { text: "Hello?" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );
    const afterStopJson = (await afterStopRes.json()) as { messages: Array<{ text: string }> };
    expect(afterStopJson.messages).toEqual([]);
  });

  it("hands over to desk and releases lock when TMS write fails", async () => {
    const db = createInMemorySupabase();
    const fixedNow = () => new Date("2026-12-23T06:00:00.000Z");
    const ndr = makeNdr({ awb: "DLV_FAIL_1", reason_code: "COD_NOT_READY" });

    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        maxRetries: 0,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("/v1/ndr?awb=")) {
            return jsonResp({ events: [ndr], next_page: null });
          }
          if (u.endsWith("/payment-mode") && init?.method === "POST") {
            return jsonResp({ error: "bad" }, 500);
          }
          if (u.endsWith("/v1/shipments/DLV_FAIL_1")) {
            return jsonResp({ awb: "DLV_FAIL_1", status: "open", timeline: [] });
          }
          return jsonResp({}, 404);
        },
      });

    const start = await (
      await handleCreateEvalConversation(
        { awb: "DLV_FAIL_1", tms_api_key: "k-fail" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();

    await handleEvalMessage(
      start.conversation_id,
      { text: "Send me a UPI link" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );
    const res = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Yes" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();

    // Must never tell customer it succeeded; must hand over to desk
    expect(res.messages[0].text.toLowerCase()).toContain("support team");
    // Lock must be released after failure
    expect(db.tables.conversations[0].locked_until).toBeNull();
  });

  it("never messages a customer again across a different order after STOP", async () => {
    const db = createInMemorySupabase();
    const ndr1 = makeNdr({
      awb: "DLV_STOP_1",
      ndr_id: "NDR_STOP_1",
      customer: { name: "E", phone: "9811112222", preferred_language: "en" },
    });
    const ndr2 = makeNdr({
      awb: "DLV_STOP_2",
      ndr_id: "NDR_STOP_2",
      customer: { name: "E", phone: "9811112222", preferred_language: "en" },
    });

    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("awb=DLV_STOP_1")) return jsonResp({ events: [ndr1], next_page: null });
          if (u.includes("awb=DLV_STOP_2")) return jsonResp({ events: [ndr2], next_page: null });
          if (u.endsWith("/opt-out") && init?.method === "POST") return jsonResp({ ok: true });
          return jsonResp({}, 404);
        },
      });

    const c1 = await (
      await handleCreateEvalConversation(
        { awb: "DLV_STOP_1", tms_api_key: "k-stop" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(c1.messages).toHaveLength(1);

    await handleEvalMessage(
      c1.conversation_id,
      { text: "STOP" },
      { supabase: db.client, createTmsClient: createTms }
    );

    // New order for the SAME customer phone under the SAME TMS key must send 0 messages
    const c2 = await (
      await handleCreateEvalConversation(
        { awb: "DLV_STOP_2", tms_api_key: "k-stop" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(c2.messages).toEqual([]);

    // New order for the SAME customer phone under a DIFFERENT TMS key must NOT be blocked
    const c3 = await (
      await handleCreateEvalConversation(
        { awb: "DLV_STOP_2", tms_api_key: "k-other-tenant" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(c3.messages).toHaveLength(1);

    const m2 = await (
      await handleEvalMessage(
        c2.conversation_id,
        { text: "Hello?" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(m2.messages).toEqual([]);
  });

  it("never sends phone numbers or addresses to the LLM even when GEMINI_API_KEY is set", async () => {
    const { classifyIntentWithLlm } = await import("@/lib/agent/llm-fallback");
    process.env.GEMINI_API_KEY = "dummy-gemini-key";
    const originalFetch = globalThis.fetch;
    let llmFetchCalled = false;
    globalThis.fetch = (async () => {
      llmFetchCalled = true;
      return jsonResp({});
    }) as typeof fetch;

    try {
      expect(await classifyIntentWithLlm("call me at +91 98765-43210")).toEqual({
        type: "unknown",
      });
      expect(await classifyIntentWithLlm("adrs: flatt 12b, nr metro")).toEqual({
        type: "unknown",
      });
      expect(llmFetchCalled).toBe(false);
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env.GEMINI_API_KEY;
    }
  });

  it("applies brand settings (formal tone, allowed languages, allowed actions)", async () => {
    const { getBrandSettings, isActionAllowed, resolveBrandLanguage } =
      await import("@/lib/agent/brand-settings");
    const { getOpeningReply } = await import("@/lib/agent/state-machine");

    const wakefit = getBrandSettings("Wakefit");
    expect(wakefit.tone).toBe("formal");
    expect(getOpeningReply("CUSTOMER_NOT_REACHABLE", "en", "Wakefit")).toMatch(
      /^Hello,/
    );
    expect(isActionAllowed("prepaid", wakefit)).toBe(true);
    expect(resolveBrandLanguage("hinglish", wakefit)).toBe("hinglish");
  });

  it("answers 'when is my delivery?' with booked date & slot without handover, and logs TMS write result in timeline", async () => {
    const db = createInMemorySupabase();
    const fixedNow = () => new Date("2026-12-23T06:00:00.000Z"); // Wed IST
    const ndr = makeNdr({
      awb: "DLV_WHEN_1",
      reason_code: "CUSTOMER_NOT_REACHABLE",
      customer: { name: "F", phone: "9876543299", preferred_language: "en" },
    });

    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("/v1/ndr?awb=")) return jsonResp({ events: [ndr], next_page: null });
          if (u.endsWith("/reattempt") && init?.method === "POST") return jsonResp({ ok: true });
          return jsonResp({}, 404);
        },
      });

    const start = await (
      await handleCreateEvalConversation(
        { awb: "DLV_WHEN_1", tms_api_key: "k-when" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();

    await handleEvalMessage(
      start.conversation_id,
      { text: "Deliver tomorrow morning please" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );
    await handleEvalMessage(
      start.conversation_id,
      { text: "Yes" },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );

    // Ask "when is my delivery?"
    const askRes = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "when is my delivery?" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();

    expect(askRes.messages[0].text).toBe(
      "Your delivery is booked for 2026-12-24 (morning)."
    );
    expect(db.tables.conversations[0].state).toBe("RESOLVED");

    const tmsEvent = db.tables.timeline_events.find(
      (e) => e.event_type === "tms_reattempt"
    );
    expect((tmsEvent?.payload as Record<string, unknown>)?.result).toBe("success");
  });

  it("replies once for an unsupported language like Marathi and continues with the delivery question", async () => {
    const db = createInMemorySupabase();
    const ndr = makeNdr({
      awb: "DLV_MR_1",
      reason_code: "CUSTOMER_NOT_REACHABLE",
      customer: { name: "G", phone: "9876543288", preferred_language: "en" },
    });

    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        fetchImpl: async (url) => {
          if (String(url).includes("/v1/ndr?awb=")) {
            return jsonResp({ events: [ndr], next_page: null });
          }
          return jsonResp({}, 404);
        },
      });

    const start = await (
      await handleCreateEvalConversation(
        { awb: "DLV_MR_1", tms_api_key: "k-mr" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();

    // First Marathi request -> notice + delivery question
    const r1 = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Can we talk in Marathi?" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(r1.messages).toHaveLength(2);
    expect(r1.messages[0].text).toBe(
      "I can help in English, Hindi, Hinglish or Tamil."
    );
    expect(r1.messages[1].text.length).toBeGreaterThan(10);

    // Second Marathi request -> only delivery question, no repeated notice
    const r2 = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Marathi please" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(r2.messages).toHaveLength(1);
    expect(r2.messages[0].text).not.toContain("I can help in English");
  });

  it("replaces old date when customer corrects it before confirming, and explains invalid Sunday/out-of-range dates", async () => {
    const db = createInMemorySupabase();
    // Fixed IST: Thursday 24 Dec 2026, 00:15 IST
    const fixedNow = () => new Date("2026-12-23T18:45:00.000Z");
    const ndr = makeNdr({
      awb: "DLV_DATE_FIX",
      reason_code: "CUSTOMER_NOT_REACHABLE",
      customer: { name: "H", phone: "9876543277", preferred_language: "en" },
    });

    let writtenBody: Record<string, unknown> | null = null;
    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("/v1/ndr?awb=")) return jsonResp({ events: [ndr], next_page: null });
          if (u.endsWith("/reattempt") && init?.method === "POST") {
            writtenBody = JSON.parse(String(init.body)) as Record<string, unknown>;
            return jsonResp({ ok: true });
          }
          return jsonResp({}, 404);
        },
      });

    const start = await (
      await handleCreateEvalConversation(
        { awb: "DLV_DATE_FIX", tms_api_key: "k-date" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();

    // 1. Try Sunday -> explains why and lists valid dates
    const sunRes = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "27-12-2026 morning" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(sunRes.messages[0].text).toContain("Sundays");
    expect(sunRes.messages[0].text).toContain("2026-12-24");
    expect(sunRes.messages[0].text).toContain("2026-12-26");

    // 2. Book tomorrow morning (2026-12-25)
    const tmrRes = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Deliver tomorrow morning" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(tmrRes.messages[0].text).toContain("2026-12-25 (morning)");

    // 3. Before confirming, correct date to "26 Dec" (without repeating slot)
    const fixRes = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Actually 26 Dec" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(fixRes.messages[0].text).toContain("2026-12-26 (morning)");

    // 4. Confirm -> writes 2026-12-26 (morning) to TMS
    const doneRes = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Yes" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(doneRes.messages[0].text).toContain("Done!");
    expect(writtenBody).toEqual({ date: "2026-12-26", slot: "morning" });
  });

  it("handles all 5 failure reasons across English, Hinglish, Hindi, and Tamil via Eval APIs", async () => {
    const db = createInMemorySupabase();
    const fixedNow = () => new Date("2026-12-23T06:00:00.000Z"); // Wed IST

    const reasons = [
      "CUSTOMER_NOT_REACHABLE",
      "ADDRESS_ISSUE",
      "FUTURE_DELIVERY_REQUESTED",
      "CUSTOMER_REFUSED",
      "COD_NOT_READY",
    ] as const;
    const languages = ["en", "hinglish", "hi", "ta"] as const;

    const turnsByCase: Record<string, Record<string, string[]>> = {
      CUSTOMER_NOT_REACHABLE: {
        en: ["Deliver tomorrow morning", "Yes"],
        hinglish: ["kal subah bhejdo", "Haan"],
        hi: ["कल सुबह भेज दीजिए", "हाँ"],
        ta: ["நாளை காலை வாருங்கள்", "ஆம்"],
      },
      FUTURE_DELIVERY_REQUESTED: {
        en: ["Deliver day after tomorrow afternoon", "Yes"],
        hinglish: ["parso dopahar theek hai", "Haan"],
        hi: ["परसों दोपहर को भेज दीजिए", "हाँ"],
        ta: ["நாளை மறுநாள் மதியம் அனுப்புங்கள்", "ஆம்"],
      },
      ADDRESS_ISSUE: {
        en: ["House 14, 2nd Cross, near SBI ATM, 560038", "Yes"],
        hinglish: ["House 14, 2nd Cross, SBI ATM ke paas, pincode 560038", "Haan"],
        hi: ["House 14, 2nd Cross, SBI ATM के पास, पिनकोड 560038", "हाँ"],
        ta: ["House 14, 2nd Cross, SBI ATM அருகில், பின்கோடு 560038", "ஆம்"],
      },
      CUSTOMER_REFUSED: {
        en: ["I never ordered this. Cancel it.", "Yes"],
        hinglish: ["Maine order hi nahi kiya. Cancel karo", "Haan"],
        hi: ["मैंने यह ऑर्डर नहीं किया। रद्द कीजिए।", "हाँ"],
        ta: ["நான் இதை ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்.", "ஆம்"],
      },
      COD_NOT_READY: {
        en: ["Send me a UPI link", "Yes"],
        hinglish: ["UPI link bhej do", "Haan"],
        hi: ["ऑनलाइन भुगतान करना है", "हाँ"],
        ta: ["ஆன்லைனில் செலுத்தலாமா?", "ஆம்"],
      },
    };

    for (const reason of reasons) {
      for (const lang of languages) {
        const awb = `DLV_${reason}_${lang}`;
        const ndr = makeNdr({
          awb,
          ndr_id: `NDR_${awb}`,
          reason_code: reason,
          customer: { name: "Test", phone: `98000000${reasons.indexOf(reason)}${languages.indexOf(lang)}`, preferred_language: lang },
        });
        let wrote = false;
        const createTms = (key: string) =>
          new TmsClient({
            apiKey: key,
            fetchImpl: async (url, init) => {
              const u = String(url);
              if (u.includes("/v1/ndr?awb=")) return jsonResp({ events: [ndr], next_page: null });
              if (u.includes("/v1/pincodes/")) return jsonResp({ pincode: "560038", serviceable: true });
              if (init?.method === "POST") {
                wrote = true;
                return jsonResp({ ok: true });
              }
              return jsonResp({}, 404);
            },
          });

        const startRes = await handleCreateEvalConversation(
          { awb, tms_api_key: `key-${awb}` },
          { supabase: db.client, createTmsClient: createTms, now: fixedNow }
        );
        expect(startRes.status).toBe(200);
        const startJson = (await startRes.json()) as { conversation_id: string; messages: Array<{ text: string }> };
        expect(startJson.messages).toHaveLength(1);

        for (const msg of turnsByCase[reason][lang]) {
          const mRes = await handleEvalMessage(
            startJson.conversation_id,
            { text: msg },
            { supabase: db.client, createTmsClient: createTms, now: fixedNow }
          );
          expect(mRes.status).toBe(200);
        }
        expect(wrote).toBe(true);
      }
    }
  });

  it("switches language on 'in english', 'hindi me', 'tamil please' and handles clear requests even in HANDOVER without human takeover", async () => {
    const db = createInMemorySupabase();
    const fixedNow = () => new Date("2026-12-23T18:45:00.000Z"); // Thu 24 Dec 00:15 IST
    const ndr = makeNdr({
      awb: "DLV_LANG_HO",
      reason_code: "CUSTOMER_NOT_REACHABLE",
      customer: { name: "J", phone: "9876543266", preferred_language: "en" },
    });

    let wrote = false;
    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("/v1/ndr?awb=")) return jsonResp({ events: [ndr], next_page: null });
          if (u.endsWith("/reattempt") && init?.method === "POST") {
            wrote = true;
            return jsonResp({ ok: true });
          }
          return jsonResp({}, 404);
        },
      });

    const start = await (
      await handleCreateEvalConversation(
        { awb: "DLV_LANG_HO", tms_api_key: "k-lang-ho" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();

    const hiSwitch = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "hindi me" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(hiSwitch.messages[0].text).toContain("नमस्ते");

    const taSwitch = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "tamil please" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(taSwitch.messages[0].text).toContain("தயவுசெய்து");

    const enSwitch = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "in english" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(enSwitch.messages[0].text).toContain("Could you please clarify");

    // Simulate HANDOVER without human takeover
    db.tables.conversations[0].state = "HANDOVER";
    db.tables.conversations[0].status = "handover";

    const bookAsk = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Deliver tomorrow morning" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(bookAsk.messages[0].text).toContain("2026-12-25 (morning)");

    const bookYes = await (
      await handleEvalMessage(
        start.conversation_id,
        { text: "Yes" },
        { supabase: db.client, createTmsClient: createTms, now: fixedNow }
      )
    ).json();
    expect(bookYes.messages[0].text).toContain("Done!");
    expect(wrote).toBe(true);
  });

  it("preserves house number and landmark across rejected pincodes, hands over after 2 rejections, and hands over on checkPincode errors", async () => {
    const db = createInMemorySupabase();
    const ndr1 = makeNdr({
      awb: "DLV_PIN_KEEP",
      ndr_id: "NDR_PIN_1",
      reason_code: "ADDRESS_ISSUE",
      customer: { name: "K", phone: "9876543255", preferred_language: "en" },
    });
    const ndr2 = makeNdr({
      awb: "DLV_PIN_2REJ",
      ndr_id: "NDR_PIN_2",
      reason_code: "ADDRESS_ISSUE",
      customer: { name: "L", phone: "9876543256", preferred_language: "en" },
    });
    const ndr3 = makeNdr({
      awb: "DLV_PIN_ERR",
      ndr_id: "NDR_PIN_3",
      reason_code: "ADDRESS_ISSUE",
      customer: { name: "M", phone: "9876543257", preferred_language: "en" },
    });

    let writtenAddress: Record<string, unknown> | null = null;
    const createTms = (key: string) =>
      new TmsClient({
        apiKey: key,
        maxRetries: 1,
        baseBackoffMs: 1,
        maxTotalWaitMs: 100,
        sleepImpl: async () => {},
        fetchImpl: async (url, init) => {
          const u = String(url);
          if (u.includes("awb=DLV_PIN_KEEP")) return jsonResp({ events: [ndr1], next_page: null });
          if (u.includes("awb=DLV_PIN_2REJ")) return jsonResp({ events: [ndr2], next_page: null });
          if (u.includes("awb=DLV_PIN_ERR")) return jsonResp({ events: [ndr3], next_page: null });
          if (u.endsWith("/v1/pincodes/800001")) {
            return jsonResp({ pincode: "800001", valid: true, serviceable: false });
          }
          if (u.endsWith("/v1/pincodes/411001")) {
            return jsonResp({ pincode: "411001", valid: true, serviceable: false });
          }
          if (u.endsWith("/v1/pincodes/560038")) {
            return jsonResp({ pincode: "560038", valid: true, serviceable: true });
          }
          if (u.endsWith("/v1/pincodes/560001")) {
            return jsonResp({ error: "server error" }, 500);
          }
          if (u.endsWith("/address") && init?.method === "POST") {
            writtenAddress = JSON.parse(String(init.body)) as Record<string, unknown>;
            return jsonResp({ ok: true });
          }
          return jsonResp({}, 404);
        },
      });

    // Case A: 1st pincode rejected (800001), then valid 560038 -> keeps house no & landmark
    const c1 = await (
      await handleCreateEvalConversation(
        { awb: "DLV_PIN_KEEP", tms_api_key: "k-pin-1" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    await handleEvalMessage(
      c1.conversation_id,
      { text: "House 14, 2nd Cross, near SBI ATM, 800001" },
      { supabase: db.client, createTmsClient: createTms }
    );
    await handleEvalMessage(
      c1.conversation_id,
      { text: "560038" },
      { supabase: db.client, createTmsClient: createTms }
    );
    await handleEvalMessage(
      c1.conversation_id,
      { text: "Yes" },
      { supabase: db.client, createTmsClient: createTms }
    );
    expect(writtenAddress).toEqual({
      line1: "House 14, 2nd Cross",
      landmark: "SBI ATM",
      city: "Bengaluru",
      pincode: "560038",
    });

    // Case B: 2 rejected pincodes (800001 then 411001) -> hand over to team
    const c2 = await (
      await handleCreateEvalConversation(
        { awb: "DLV_PIN_2REJ", tms_api_key: "k-pin-2" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    await handleEvalMessage(
      c2.conversation_id,
      { text: "Flat 9, MG Road, near Metro, 800001" },
      { supabase: db.client, createTmsClient: createTms }
    );
    const rej2 = await (
      await handleEvalMessage(
        c2.conversation_id,
        { text: "411001" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(rej2.messages[0].text.toLowerCase()).toContain("support team");

    // Case C: checkPincode 500 error -> retries then hands over, never says "not serviceable"
    const c3 = await (
      await handleCreateEvalConversation(
        { awb: "DLV_PIN_ERR", tms_api_key: "k-pin-3" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    const errRes = await (
      await handleEvalMessage(
        c3.conversation_id,
        { text: "Flat 9, MG Road, near Metro, 560001" },
        { supabase: db.client, createTmsClient: createTms }
      )
    ).json();
    expect(errRes.messages[0].text.toLowerCase()).not.toContain("not serviceable");
    expect(errRes.messages[0].text.toLowerCase()).toContain("support team");
  });
});
