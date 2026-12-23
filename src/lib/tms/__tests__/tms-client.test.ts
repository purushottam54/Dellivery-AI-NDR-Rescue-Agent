import { describe, expect, it } from "vitest";
import { TmsApiError, TmsClient } from "../client";
import { buildIdempotencyKey } from "../idempotency";
import { PerKeyRateLimiter } from "../rate-limiter";

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function createFakeClock(initialMs = 1_000_000) {
  let now = initialMs;
  const sleeps: number[] = [];
  return {
    now: () => now,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    },
    sleeps,
  };
}

describe("buildIdempotencyKey", () => {
  it("is deterministic and invariant to object key order", () => {
    const k1 = buildIdempotencyKey("DLVSAMPLE100000", "reattempt", {
      date: "2026-12-24",
      slot: "morning",
      note: "call first",
    });
    const k2 = buildIdempotencyKey("DLVSAMPLE100000", "reattempt", {
      note: "call first",
      slot: "morning",
      date: "2026-12-24",
    });
    const k3 = buildIdempotencyKey("DLVSAMPLE100000", "reattempt", {
      date: "2026-12-25",
      slot: "morning",
      note: "call first",
    });

    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
  });
});

describe("PerKeyRateLimiter", () => {
  it("enforces 30 req/min per key and keeps different keys independent", async () => {
    const clock = createFakeClock(1_000_000);
    const limiter = new PerKeyRateLimiter({
      maxRequests: 30,
      windowMs: 60_000,
      nowImpl: clock.now,
      sleepImpl: clock.sleep,
    });

    // 30 requests for keyA should not wait
    for (let i = 0; i < 30; i++) {
      const waited = await limiter.acquire("keyA", 70_000);
      expect(waited).toBe(0);
    }

    // keyB is independent and should not wait
    expect(await limiter.acquire("keyB", 70_000)).toBe(0);

    // 31st request for keyA must wait until window expires (~60_000ms)
    const waited31 = await limiter.acquire("keyA", 70_000);
    expect(waited31).toBe(60_000);
    expect(clock.sleeps).toEqual([60_000]);
  });
});

describe("TmsClient retries, 429, 4xx, and idempotency", () => {
  it("retries 5xx with backoff and reuses the exact same Idempotency-Key", async () => {
    const clock = createFakeClock();
    const seenKeys: Array<string | null> = [];
    let calls = 0;

    const client = new TmsClient({
      apiKey: "test-key-1",
      maxRetries: 3,
      baseBackoffMs: 100,
      maxTotalWaitMs: 5_000,
      nowImpl: clock.now,
      sleepImpl: clock.sleep,
      randomImpl: () => 0,
      fetchImpl: async (_url, init) => {
        calls += 1;
        const headers = new Headers(init?.headers);
        seenKeys.push(headers.get("Idempotency-Key"));
        if (calls < 3) {
          return jsonResponse({ error: "flaky" }, 503);
        }
        return jsonResponse({ ok: true, status: "scheduled" }, 200);
      },
    });

    const result = await client.scheduleReattempt("DLV123", {
      date: "2026-12-24",
      slot: "afternoon",
    });

    expect(result.ok).toBe(true);
    expect(result.reconciled).toBe(false);
    expect(calls).toBe(3);
    expect(seenKeys).toHaveLength(3);
    expect(seenKeys[0]).toBeTruthy();
    expect(new Set(seenKeys).size).toBe(1);
    expect(clock.sleeps).toEqual([100, 200]);
  });

  it("honours 429 Retry-After in seconds", async () => {
    const clock = createFakeClock();
    let calls = 0;

    const client = new TmsClient({
      apiKey: "test-key-2",
      maxRetries: 2,
      maxTotalWaitMs: 10_000,
      nowImpl: clock.now,
      sleepImpl: clock.sleep,
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse({ error: "rate limited" }, 429, {
            "Retry-After": "2",
          });
        }
        return jsonResponse({ events: [], next_page: null }, 200);
      },
    });

    const res = await client.listNdrs({ status: "open", page: 1 });
    expect(res.events).toEqual([]);
    expect(calls).toBe(2);
    expect(clock.sleeps).toEqual([2_000]);
  });

  it("does NOT retry 4xx errors other than 429", async () => {
    const clock = createFakeClock();
    let calls = 0;

    const client = new TmsClient({
      apiKey: "test-key-3",
      maxRetries: 3,
      nowImpl: clock.now,
      sleepImpl: clock.sleep,
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({ error: "invalid pincode" }, 422);
      },
    });

    await expect(
      client.updateAddress("DLV123", {
        line1: "12 MG Road",
        landmark: "Metro",
        city: "Bengaluru",
        pincode: "99999",
      })
    ).rejects.toThrow(TmsApiError);

    expect(calls).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  it("caps total wait time when Retry-After exceeds maxTotalWaitMs", async () => {
    const clock = createFakeClock();
    let calls = 0;

    const client = new TmsClient({
      apiKey: "test-key-4",
      maxRetries: 3,
      maxTotalWaitMs: 3_000,
      nowImpl: clock.now,
      sleepImpl: clock.sleep,
      fetchImpl: async () => {
        calls += 1;
        return jsonResponse({ error: "rate limited" }, 429, {
          "Retry-After": "10",
        });
      },
    });

    await expect(client.listNdrs({ page: 1 })).rejects.toThrow(/maxTotalWaitMs/);
    expect(calls).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  it("reconciles via GET shipment timeline when write succeeds on server but response is lost", async () => {
    const clock = createFakeClock();
    const payload = { date: "2026-12-24", slot: "morning" as const };
    const expectedKey = buildIdempotencyKey("DLV999", "reattempt", payload);
    const requestLog: string[] = [];

    const client = new TmsClient({
      apiKey: "test-key-5",
      maxRetries: 2,
      baseBackoffMs: 50,
      maxTotalWaitMs: 5_000,
      nowImpl: clock.now,
      sleepImpl: clock.sleep,
      randomImpl: () => 0,
      fetchImpl: async (url, init) => {
        const method = init?.method ?? "GET";
        requestLog.push(`${method} ${String(url)}`);
        if (method === "POST" && String(url).endsWith("/reattempt")) {
          // Simulate response lost / 504 gateway timeout on every attempt
          return jsonResponse({ error: "gateway timeout" }, 504);
        }
        if (method === "GET" && String(url).endsWith("/v1/shipments/DLV999")) {
          return jsonResponse(
            {
              awb: "DLV999",
              status: "reattempt_scheduled",
              timeline: [
                {
                  event: "reattempt_scheduled",
                  date: "2026-12-24",
                  slot: "morning",
                  idempotency_key: expectedKey,
                },
              ],
            },
            200
          );
        }
        return jsonResponse({}, 404);
      },
    });

    const result = await client.scheduleReattempt("DLV999", payload);

    expect(result.ok).toBe(true);
    expect(result.reconciled).toBe(true);
    expect(result.idempotencyKey).toBe(expectedKey);
    // 3 POST attempts (initial + 2 retries) followed by 1 GET reconciliation
    expect(requestLog.filter((r) => r.startsWith("POST"))).toHaveLength(3);
    expect(requestLog.filter((r) => r.startsWith("GET"))).toHaveLength(1);
  });
});
