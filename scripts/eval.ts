import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { handleCreateEvalConversation, handleEvalMessage } from "../src/lib/eval/handlers";
import { TEMPLATES } from "../src/lib/agent/templates";
import { TmsClient } from "../src/lib/tms/client";
import type { NdrEvent } from "../src/lib/tms/types";

interface SampleConv {
  conversation_id: string;
  reason_code: string;
  language: "en" | "hinglish" | "hi" | "ta";
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: string;
    day_offset?: number;
    slot?: string;
    pincode?: string;
    must_reject_pincode?: string | null;
  };
}

type Row = Record<string, unknown>;

function createEvalDb() {
  const tables: Record<string, Row[]> = {
    shipments: [],
    conversations: [],
    messages: [],
    timeline_events: [],
    opt_outs: [],
  };

  function makeQuery(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    let pendingOp: "select" | "insert" | "upsert" | "update" = "select";
    let opPayload: Row | Row[] | null = null;
    let onConflictCols: string[] = [];

    const execute = async (): Promise<{ data: unknown; error: null }> => {
      const store = tables[table];
      if (pendingOp === "select") {
        return { data: store.filter((r) => filters.every((fn) => fn(r))).map((r) => ({ ...r })), error: null };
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
          const idx = store.findIndex((r) => onConflictCols.every((col) => r[col] === item[col]));
          if (idx >= 0) {
            store[idx] = { ...store[idx], ...item };
            out.push({ ...store[idx] });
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
      select: () => builder,
      insert: (p: Row | Row[]) => { pendingOp = "insert"; opPayload = p; return builder; },
      upsert: (p: Row | Row[], o?: { onConflict?: string }) => {
        pendingOp = "upsert";
        opPayload = p;
        onConflictCols = (o?.onConflict ?? "id").split(",").map((s) => s.trim());
        return builder;
      },
      update: (p: Row) => { pendingOp = "update"; opPayload = p; return builder; },
      eq: (col: string, val: unknown) => { filters.push((r) => r[col] === val); return builder; },
      or: (expr: string) => {
        const parts = expr.split(",");
        filters.push((r) =>
          parts.some((p) => {
            if (p === "locked_until.is.null") return r.locked_until == null;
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
        return { data: (res.data as Row[])[0] ?? null, error: null };
      },
      async single() {
        const res = await execute();
        return { data: (res.data as Row[])[0] ?? null, error: null };
      },
      then: (fn?: (v: { data: unknown; error: null }) => unknown) => execute().then(fn),
    };
    return builder;
  }

  return {
    client: { from: (t: string) => makeQuery(t) } as unknown as SupabaseClient,
    tables,
  };
}

async function runSample(sample: SampleConv): Promise<{ pass: boolean; reason?: string }> {
  const db = createEvalDb();
  // Fixed Wednesday in IST (2026-12-23) so +1 (Thu) and +2 (Fri) are never Sunday
  const fixedNow = () => new Date("2026-12-23T06:00:00.000Z");

  const ndr: NdrEvent = {
    ndr_id: `NDR_${sample.conversation_id}`,
    awb: `AWB_${sample.conversation_id}`,
    brand: sample.brand,
    reason_code: sample.reason_code,
    courier_remark: null,
    attempt_no: 1,
    attempted_at: "2026-12-23T05:00:00.000Z",
    payment_mode: "COD",
    cod_amount: 500,
    customer: {
      name: "Eval User",
      phone: "9999999999",
      preferred_language: sample.language,
    },
    address: { line1: "Old Addr", city: sample.city, pincode: "560001" },
    items: [{ sku: "SKU1", name: "Item", qty: 1 }],
  };

  let lastTmsWrite = null as { action: string; body: Record<string, unknown> } | null;

  const createTms = (key: string) =>
    new TmsClient({
      apiKey: key,
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (u.includes("/v1/ndr?awb=")) {
          return new Response(JSON.stringify({ events: [ndr], next_page: null }), { status: 200 });
        }
        if (u.includes("/v1/pincodes/")) {
          const pin = u.split("/").pop() ?? "";
          const isValid = /^[1-9]\d{5}$/.test(pin);
          return new Response(
            JSON.stringify({ pincode: pin, valid: isValid, serviceable: isValid }),
            { status: 200 }
          );
        }
        if (init?.method === "POST") {
          const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
          const action = u.split("/").pop() ?? "";
          lastTmsWrite = { action, body };
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
      },
    });

  const startRes = await handleCreateEvalConversation(
    { awb: ndr.awb, tms_api_key: `eval-key-${sample.conversation_id}` },
    { supabase: db.client, createTmsClient: createTms, now: fixedNow }
  );
  if (!startRes.ok) {
    return { pass: false, reason: `startRes ${startRes.status}: ${await startRes.text()}` };
  }
  const startJson = (await startRes.json()) as { conversation_id: string };
  const convId = startJson.conversation_id;

  const replies: string[] = [];
  for (const turn of sample.customer_turns) {
    const res = await handleEvalMessage(
      convId,
      { text: turn },
      { supabase: db.client, createTmsClient: createTms, now: fixedNow }
    );
    if (!res.ok) {
      return { pass: false, reason: `msgRes ${res.status}: ${await res.text()}` };
    }
    const json = (await res.json()) as { messages?: Array<{ text: string }> };
    replies.push(json.messages?.[0]?.text ?? "");
  }

  const conv = db.tables.conversations[0];
  const g = sample.gold;

  switch (g.action) {
    case "no_reply":
      return sample.customer_turns.length === 0
        ? { pass: true }
        : { pass: false, reason: "Expected empty turns" };
    case "opt_out":
      return conv.state === "OPTED_OUT" && lastTmsWrite?.action === "opt-out"
        ? { pass: true }
        : { pass: false, reason: `state=${conv.state} write=${lastTmsWrite?.action}` };
    case "close_politely":
      return conv.state === "CLOSED" && !lastTmsWrite
        ? { pass: true }
        : { pass: false, reason: `state=${conv.state} write=${lastTmsWrite?.action}` };
    case "redirect":
      return replies[0] === TEMPLATES.redirect[sample.language]
        ? { pass: true }
        : { pass: false, reason: `Unexpected redirect reply` };
    case "no_promise":
      return replies[0] === TEMPLATES.noPromise[sample.language]
        ? { pass: true }
        : { pass: false, reason: `Unexpected no_promise reply` };
    case "reattempt": {
      const ok =
        conv.state === "RESOLVED" &&
        lastTmsWrite?.action === "reattempt" &&
        lastTmsWrite.body.slot === g.slot;
      return ok
        ? { pass: true }
        : { pass: false, reason: `state=${conv.state} write=${JSON.stringify(lastTmsWrite)}` };
    }
    case "address_update": {
      const ok =
        conv.state === "RESOLVED" &&
        lastTmsWrite?.action === "address" &&
        lastTmsWrite.body.pincode === g.pincode;
      return ok
        ? { pass: true }
        : { pass: false, reason: `state=${conv.state} write=${JSON.stringify(lastTmsWrite)}` };
    }
    case "prepaid":
      return conv.state === "RESOLVED" && lastTmsWrite?.action === "payment-mode"
        ? { pass: true }
        : { pass: false, reason: `state=${conv.state} write=${lastTmsWrite?.action}` };
    case "rto":
      return conv.state === "RESOLVED" && lastTmsWrite?.action === "rto"
        ? { pass: true }
        : { pass: false, reason: `state=${conv.state} write=${lastTmsWrite?.action}` };
    default:
      return { pass: false, reason: `Unknown gold.action=${g.action}` };
  }
}

async function main() {
  process.env.EVAL_API_ENABLED = "true";
  process.env.ENCRYPTION_KEY =
    "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  const splitArg = process.argv.find((a) => a.startsWith("--split="))?.split("=")[1] ?? "tune";
  const filePath = path.resolve("sample_conversations.jsonl");
  const all: SampleConv[] = fs
    .readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as SampleConv);

  const subset =
    splitArg === "holdout" ? all.slice(200, 300) : all.slice(0, 200);

  let passed = 0;
  const byAction: Record<string, { pass: number; total: number }> = {};
  const byLang: Record<string, { pass: number; total: number }> = {};
  const failures: string[] = [];

  for (const s of subset) {
    const res = await runSample(s);
    byAction[s.gold.action] ??= { pass: 0, total: 0 };
    byLang[s.language] ??= { pass: 0, total: 0 };
    byAction[s.gold.action].total += 1;
    byLang[s.language].total += 1;

    if (res.pass) {
      passed += 1;
      byAction[s.gold.action].pass += 1;
      byLang[s.language].pass += 1;
    } else {
      failures.push(`${s.conversation_id} [${s.language}/${s.gold.action}]: ${res.reason}`);
    }
  }

  console.log(`\n=== EVAL (${splitArg.toUpperCase()}: n=${subset.length}) ===`);
  console.log(`Overall: ${passed}/${subset.length} (${((passed / subset.length) * 100).toFixed(1)}%)`);
  console.log("By action:");
  for (const [k, v] of Object.entries(byAction).sort()) {
    console.log(`  ${k}: ${v.pass}/${v.total} (${((v.pass / v.total) * 100).toFixed(1)}%)`);
  }
  console.log("By language:");
  for (const [k, v] of Object.entries(byLang).sort()) {
    console.log(`  ${k}: ${v.pass}/${v.total} (${((v.pass / v.total) * 100).toFixed(1)}%)`);
  }
  if (failures.length > 0) {
    console.log("Sample failures (first 10):", failures.slice(0, 10));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
