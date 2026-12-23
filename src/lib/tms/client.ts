import { createHash } from "node:crypto";
import { buildIdempotencyKey } from "./idempotency";
import { PerKeyRateLimiter, sharedKeyRateLimiter } from "./rate-limiter";
import type {
  AddressUpdatePayload,
  NdrEvent,
  NdrListResponse,
  OptOutPayload,
  PaymentModePayload,
  PincodeServiceability,
  ReattemptPayload,
  RtoPayload,
  Shipment,
  ShipmentTimelineEntry,
  TmsClientOptions,
  TmsWriteAction,
  TmsWriteResult,
} from "./types";

export class TmsApiError extends Error {
  readonly status: number;
  readonly retryable: boolean;

  constructor(message: string, status: number, retryable: boolean) {
    super(message);
    this.name = "TmsApiError";
    this.status = status;
    this.retryable = retryable;
  }
}

const DEFAULT_BASE_URL = "https://d2fx6o52qv8n2b.cloudfront.net";

export function parseRetryAfterMs(
  headerValue: string | null,
  nowMs: number
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.ceil(Number(trimmed) * 1000));
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return null;
}

function isTimelineMatch(
  entry: ShipmentTimelineEntry,
  action: TmsWriteAction,
  idempotencyKey: string,
  payload: unknown
): boolean {
  if (entry.idempotency_key && entry.idempotency_key === idempotencyKey) {
    return true;
  }

  const label = String(
    entry.event ?? entry.type ?? entry.action ?? ""
  ).toLowerCase();
  const body = (payload ?? {}) as Record<string, unknown>;

  switch (action) {
    case "reattempt":
      return (
        label.includes("reattempt") &&
        (!body.date || entry.date === body.date) &&
        (!body.slot || entry.slot === body.slot)
      );
    case "address":
      return (
        label.includes("address") &&
        (!body.pincode || entry.pincode === body.pincode)
      );
    case "payment-mode":
      return (
        (label.includes("payment") || label.includes("prepaid")) &&
        (!body.mode || entry.mode === body.mode)
      );
    case "rto":
      return label.includes("rto");
    case "opt-out":
      return label.includes("opt_out") || label.includes("opt-out") || label.includes("optout");
    default:
      return false;
  }
}

export class TmsClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxTotalWaitMs: number;
  private readonly baseBackoffMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly rateLimiter: PerKeyRateLimiter;

  constructor(options: TmsClientOptions) {
    if (!options.apiKey || !options.apiKey.trim()) {
      throw new Error("TmsClient requires a non-empty apiKey");
    }
    this.apiKey = options.apiKey.trim();
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.maxRetries = options.maxRetries ?? 3;
    this.maxTotalWaitMs = options.maxTotalWaitMs ?? 12_000;
    this.baseBackoffMs = options.baseBackoffMs ?? 300;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.nowImpl ?? (() => Date.now());
    this.sleep =
      options.sleepImpl ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.random = options.randomImpl ?? (() => Math.random());

    // Use a custom limiter if custom clock/sleep/limit are injected (e.g. tests),
    // otherwise share the per-key process limiter.
    if (
      options.maxRequestsPerMinute !== undefined ||
      options.nowImpl !== undefined ||
      options.sleepImpl !== undefined
    ) {
      this.rateLimiter = new PerKeyRateLimiter({
        maxRequests: options.maxRequestsPerMinute ?? 30,
        windowMs: 60_000,
        nowImpl: this.now,
        sleepImpl: this.sleep,
      });
    } else {
      this.rateLimiter = sharedKeyRateLimiter;
    }
  }

  /**
   * Returns a non-reversible hash of this client's API key for tenant-scoped
   * operations (such as opt_outs) without ever exposing the raw key.
   */
  getKeyHash(): string {
    return createHash("sha256").update(this.apiKey).digest("hex").slice(0, 32);
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    options?: {
      body?: unknown;
      idempotencyKey?: string;
    }
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const startMs = this.now();
    let attempt = 0;

    while (true) {
      const elapsedMs = this.now() - startMs;
      const remainingBudgetMs = Math.max(0, this.maxTotalWaitMs - elapsedMs);

      await this.rateLimiter.acquire(this.apiKey, remainingBudgetMs);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: "application/json",
        };
        if (options?.body !== undefined) {
          headers["Content-Type"] = "application/json";
        }
        if (options?.idempotencyKey) {
          headers["Idempotency-Key"] = options.idempotencyKey;
        }

        const res = await this.fetchImpl(url, {
          method,
          headers,
          body:
            options?.body !== undefined
              ? JSON.stringify(options.body)
              : undefined,
          signal: controller.signal,
        });

        clearTimeout(timer);

        if (res.ok) {
          const text = await res.text();
          return (text ? JSON.parse(text) : {}) as T;
        }

        // 4xx other than 429 must NEVER be retried.
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw new TmsApiError(
            `TMS ${method} ${path} failed with HTTP ${res.status}`,
            res.status,
            false
          );
        }

        // 429 or 5xx
        const retryAfterMs =
          res.status === 429
            ? parseRetryAfterMs(res.headers.get("Retry-After"), this.now())
            : null;

        if (attempt >= this.maxRetries) {
          throw new TmsApiError(
            `TMS ${method} ${path} failed after ${attempt} retries (HTTP ${res.status})`,
            res.status,
            true
          );
        }

        const waitMs = this.computeWaitMs(attempt, retryAfterMs);
        const nowElapsed = this.now() - startMs;
        if (nowElapsed + waitMs > this.maxTotalWaitMs) {
          throw new TmsApiError(
            `TMS ${method} ${path} aborted: retry wait (${waitMs}ms) exceeds maxTotalWaitMs (${this.maxTotalWaitMs}ms)`,
            res.status,
            true
          );
        }

        await this.sleep(waitMs);
        attempt += 1;
      } catch (err) {
        clearTimeout(timer);

        if (err instanceof TmsApiError && !err.retryable) {
          throw err;
        }

        if (attempt >= this.maxRetries) {
          if (err instanceof TmsApiError) throw err;
          const isAbort =
            err instanceof Error && err.name === "AbortError";
          throw new TmsApiError(
            isAbort
              ? `TMS ${method} ${path} timed out after ${attempt} retries`
              : `TMS ${method} ${path} network error after ${attempt} retries`,
            isAbort ? 408 : 503,
            true
          );
        }

        if (err instanceof TmsApiError && err.message.includes("maxTotalWaitMs")) {
          throw err;
        }

        const waitMs = this.computeWaitMs(attempt, null);
        const nowElapsed = this.now() - startMs;
        if (nowElapsed + waitMs > this.maxTotalWaitMs) {
          throw new TmsApiError(
            `TMS ${method} ${path} aborted: retry wait exceeds maxTotalWaitMs`,
            408,
            true
          );
        }

        await this.sleep(waitMs);
        attempt += 1;
      }
    }
  }

  private computeWaitMs(attempt: number, retryAfterMs: number | null): number {
    if (retryAfterMs !== null) {
      return retryAfterMs;
    }
    const exp = this.baseBackoffMs * Math.pow(2, attempt);
    const jitter = Math.floor(this.random() * Math.max(1, exp * 0.25));
    return exp + jitter;
  }

  async listNdrs(params: {
    status?: "open" | "closed";
    page?: number;
    perPage?: number;
    awb?: string;
  } = {}): Promise<{ events: NdrEvent[]; nextPage: number | null }> {
    const qs = new URLSearchParams();
    if (params.status) qs.set("status", params.status);
    if (params.page !== undefined) qs.set("page", String(params.page));
    if (params.perPage !== undefined) qs.set("per_page", String(params.perPage));
    if (params.awb) qs.set("awb", params.awb);

    const query = qs.toString();
    const res = await this.request<NdrListResponse>(
      "GET",
      `/v1/ndr${query ? `?${query}` : ""}`
    );
    const events = res.events ?? res.data ?? [];
    return {
      events,
      nextPage: res.next_page ?? null,
    };
  }

  async fetchNdrPages(params: {
    status?: "open" | "closed";
    startPage?: number;
    perPage?: number;
    maxPages?: number;
  } = {}): Promise<{
    events: NdrEvent[];
    nextPage: number | null;
    pagesFetched: number;
    done: boolean;
  }> {
    const status = params.status ?? "open";
    const perPage = params.perPage ?? 50;
    const maxPages = Math.max(1, params.maxPages ?? 3);

    let currentPage: number | null = params.startPage ?? 1;
    let pagesFetched = 0;
    const allEvents: NdrEvent[] = [];

    while (currentPage !== null && pagesFetched < maxPages) {
      const { events, nextPage } = await this.listNdrs({
        status,
        page: currentPage,
        perPage,
      });
      allEvents.push(...events);
      pagesFetched += 1;
      currentPage = nextPage;
    }

    return {
      events: allEvents,
      nextPage: currentPage,
      pagesFetched,
      done: currentPage === null,
    };
  }

  async getShipment(awb: string): Promise<Shipment> {
    return this.request<Shipment>(
      "GET",
      `/v1/shipments/${encodeURIComponent(awb)}`
    );
  }

  async checkPincode(pincode: string): Promise<PincodeServiceability> {
    return this.request<PincodeServiceability>(
      "GET",
      `/v1/pincodes/${encodeURIComponent(pincode)}`
    );
  }

  private async writeWithReconciliation<T>(
    awb: string,
    action: TmsWriteAction,
    path: string,
    payload: unknown
  ): Promise<TmsWriteResult<T | Shipment>> {
    const idempotencyKey = buildIdempotencyKey(awb, action, payload);

    try {
      const data = await this.request<T>("POST", path, {
        body: payload,
        idempotencyKey,
      });
      return {
        ok: true,
        reconciled: false,
        idempotencyKey,
        data,
      };
    } catch (err) {
      // Non-retryable 4xx (e.g. 400, 422) means the write was rejected, not lost.
      if (err instanceof TmsApiError && !err.retryable) {
        throw err;
      }

      // After retries fail (e.g. 5xx or timeout where response may have been lost),
      // GET the shipment and check its timeline before marking the write failed.
      const shipment = await this.getShipment(awb);
      const timeline = Array.isArray(shipment.timeline) ? shipment.timeline : [];
      const alreadyApplied = timeline.some((entry) =>
        isTimelineMatch(entry, action, idempotencyKey, payload)
      );

      if (alreadyApplied) {
        return {
          ok: true,
          reconciled: true,
          idempotencyKey,
          data: shipment,
        };
      }

      throw err;
    }
  }

  async scheduleReattempt(
    awb: string,
    payload: ReattemptPayload
  ): Promise<TmsWriteResult> {
    return this.writeWithReconciliation(
      awb,
      "reattempt",
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      payload
    );
  }

  async updateAddress(
    awb: string,
    payload: AddressUpdatePayload
  ): Promise<TmsWriteResult> {
    return this.writeWithReconciliation(
      awb,
      "address",
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      payload
    );
  }

  async switchToPrepaid(
    awb: string,
    payload: PaymentModePayload = { mode: "prepaid" }
  ): Promise<TmsWriteResult> {
    return this.writeWithReconciliation(
      awb,
      "payment-mode",
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      payload
    );
  }

  async markRto(awb: string, payload: RtoPayload): Promise<TmsWriteResult> {
    return this.writeWithReconciliation(
      awb,
      "rto",
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      payload
    );
  }

  async optOut(
    awb: string,
    payload: OptOutPayload = {}
  ): Promise<TmsWriteResult> {
    return this.writeWithReconciliation(
      awb,
      "opt-out",
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      payload
    );
  }
}
