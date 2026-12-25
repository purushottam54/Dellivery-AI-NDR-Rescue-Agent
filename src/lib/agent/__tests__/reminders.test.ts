import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  getHandoverWaitMinutes,
  getReminderWaitMinutes,
  processNoReplyReminders,
} from "../reminders";

type Row = Record<string, unknown>;

function createReminderTestDb(initialConvs: Row[], initialShipments: Row[]) {
  const tables: Record<string, Row[]> = {
    shipments: initialShipments,
    conversations: initialConvs,
    messages: [],
    timeline_events: [],
    opt_outs: [],
  };

  function makeQuery(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    let pendingOp: "select" | "insert" | "update" = "select";
    let opPayload: Row | null = null;

    const execute = async (): Promise<{ data: unknown; error: null }> => {
      const store = tables[table];
      if (pendingOp === "select") {
        return { data: store.filter((r) => filters.every((fn) => fn(r))).map((r) => ({ ...r })), error: null };
      }
      if (pendingOp === "insert") {
        const row = { id: randomUUID(), created_at: new Date().toISOString(), ...opPayload };
        store.push(row);
        return { data: [row], error: null };
      }
      if (pendingOp === "update") {
        const updated: Row[] = [];
        for (let i = 0; i < store.length; i++) {
          if (filters.every((fn) => fn(store[i]))) {
            store[i] = { ...store[i], ...opPayload };
            updated.push({ ...store[i] });
          }
        }
        return { data: updated, error: null };
      }
      return { data: [], error: null };
    };

    const builder = {
      select: () => builder,
      insert: (p: Row) => { pendingOp = "insert"; opPayload = p; return builder; },
      update: (p: Row) => { pendingOp = "update"; opPayload = p; return builder; },
      eq: (col: string, val: unknown) => { filters.push((r) => r[col] === val); return builder; },
      is: (col: string, val: unknown) => { filters.push((r) => (r[col] ?? null) === val); return builder; },
      lte: (col: string, val: string) => {
        filters.push((r) => typeof r[col] === "string" && (r[col] as string) <= val);
        return builder;
      },
      async maybeSingle() {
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

describe("processNoReplyReminders", () => {
  it("reads REMINDER_WAIT_MINUTES and HANDOVER_WAIT_MINUTES from env", () => {
    process.env.REMINDER_WAIT_MINUTES = "15";
    process.env.HANDOVER_WAIT_MINUTES = "45";
    expect(getReminderWaitMinutes()).toBe(15);
    expect(getHandoverWaitMinutes()).toBe(45);
    delete process.env.REMINDER_WAIT_MINUTES;
    delete process.env.HANDOVER_WAIT_MINUTES;
  });

  it("waits for reminder time, sends 1 reminder, does nothing on immediate 2nd run, then hands over after handover wait, and skips eval chats", async () => {
    const t0 = new Date("2026-12-25T10:00:00.000Z");
    const db = createReminderTestDb(
      [
        {
          id: "conv-real",
          shipment_id: "ship-real",
          awb: "DLV_REAL",
          language: "en",
          status: "active",
          state: "AWAITING_SLOT",
          turn_count: 0,
          reminder_sent_at: null,
          is_eval: false,
          created_at: t0.toISOString(),
        },
        {
          id: "conv-eval",
          shipment_id: "ship-eval",
          awb: "DLV_EVAL",
          language: "en",
          status: "active",
          state: "AWAITING_SLOT",
          turn_count: 0,
          reminder_sent_at: null,
          is_eval: true,
          created_at: t0.toISOString(),
        },
      ],
      [
        { id: "ship-real", customer_phone: "9876543210" },
        { id: "ship-eval", customer_phone: "9876543211" },
      ]
    );

    // 1. At t0 + 10 min (before 30 min reminder wait): nothing happens
    const rEarly = await processNoReplyReminders(db.client, {
      reminderWaitMinutes: 30,
      handoverWaitMinutes: 60,
      now: new Date(t0.getTime() + 10 * 60_000),
    });
    expect(rEarly).toEqual({
      remindersSent: 0,
      escalatedToHandover: 0,
      skippedOptOuts: 0,
    });

    // 2. At t0 + 35 min: sends 1 reminder to real chat only (skips eval chat)
    const tRemind = new Date(t0.getTime() + 35 * 60_000);
    const rRemind = await processNoReplyReminders(db.client, {
      reminderWaitMinutes: 30,
      handoverWaitMinutes: 60,
      now: tRemind,
    });
    expect(rRemind).toEqual({
      remindersSent: 1,
      escalatedToHandover: 0,
      skippedOptOuts: 0,
    });
    expect(db.tables.messages).toHaveLength(1);
    expect(db.tables.conversations[1].status).toBe("active"); // eval untouched

    // 3. Running twice in a row immediately does NOTHING
    const rSecond = await processNoReplyReminders(db.client, {
      reminderWaitMinutes: 30,
      handoverWaitMinutes: 60,
      now: new Date(tRemind.getTime() + 1_000),
    });
    expect(rSecond).toEqual({
      remindersSent: 0,
      escalatedToHandover: 0,
      skippedOptOuts: 0,
    });

    // 4. At tRemind + 65 min (after 60 min handover wait): hands over real chat
    const rHandover = await processNoReplyReminders(db.client, {
      reminderWaitMinutes: 30,
      handoverWaitMinutes: 60,
      now: new Date(tRemind.getTime() + 65 * 60_000),
    });
    expect(rHandover).toEqual({
      remindersSent: 0,
      escalatedToHandover: 1,
      skippedOptOuts: 0,
    });
    expect(db.tables.conversations[0].status).toBe("handover");
    expect(db.tables.conversations[1].status).toBe("active"); // eval still untouched
  });

  it("never sends two reminders to the same chat when two jobs run concurrently", async () => {
    const t0 = new Date("2026-12-25T10:00:00.000Z");
    const db = createReminderTestDb(
      [
        {
          id: "conv-race",
          shipment_id: "ship-race",
          awb: "DLV_RACE",
          language: "en",
          status: "active",
          state: "AWAITING_SLOT",
          turn_count: 0,
          reminder_sent_at: null,
          is_eval: false,
          created_at: t0.toISOString(),
        },
      ],
      [{ id: "ship-race", customer_phone: "9876543299" }]
    );

    const runTime = new Date(t0.getTime() + 35 * 60_000);
    const [resA, resB] = await Promise.all([
      processNoReplyReminders(db.client, {
        reminderWaitMinutes: 30,
        handoverWaitMinutes: 60,
        now: runTime,
      }),
      processNoReplyReminders(db.client, {
        reminderWaitMinutes: 30,
        handoverWaitMinutes: 60,
        now: runTime,
      }),
    ]);

    expect(resA.remindersSent + resB.remindersSent).toBe(1);
    expect(db.tables.messages).toHaveLength(1);
  });
});
