export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  nowImpl?: () => number;
  sleepImpl?: (ms: number) => Promise<void>;
}

/**
 * In-memory sliding-window rate limiter keyed by TMS API key.
 * Note: On Vercel Serverless, memory is per-instance and not shared globally;
 * callers must still handle HTTP 429 + Retry-After responses.
 */
export class PerKeyRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timestampsByKey = new Map<string, number[]>();

  constructor(options: RateLimiterOptions = {}) {
    this.maxRequests = options.maxRequests ?? 30;
    this.windowMs = options.windowMs ?? 60_000;
    this.now = options.nowImpl ?? (() => Date.now());
    this.sleep =
      options.sleepImpl ??
      ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /**
   * Acquires a slot for the given key, waiting if needed up to maxWaitMs.
   * Returns the wait duration in ms, or throws if waiting would exceed maxWaitMs.
   */
  async acquire(key: string, maxWaitMs = 15_000): Promise<number> {
    let totalWaited = 0;

    while (true) {
      const currentNow = this.now();
      const cutoff = currentNow - this.windowMs;
      const existing = this.timestampsByKey.get(key) ?? [];
      const active = existing.filter((ts) => ts > cutoff);

      if (active.length < this.maxRequests) {
        active.push(currentNow);
        this.timestampsByKey.set(key, active);
        return totalWaited;
      }

      const oldest = active[0];
      const waitMs = Math.max(1, oldest + this.windowMs - currentNow);
      if (totalWaited + waitMs > maxWaitMs) {
        throw new Error(
          `Rate limit wait (${waitMs}ms) exceeds remaining budget (${maxWaitMs - totalWaited}ms)`
        );
      }

      await this.sleep(waitMs);
      totalWaited += waitMs;
    }
  }

  reset(key?: string): void {
    if (key) {
      this.timestampsByKey.delete(key);
    } else {
      this.timestampsByKey.clear();
    }
  }
}

// Shared per-process registry so multiple TmsClient instances with the same
// API key share the 30 req/min budget within a single Node/serverless instance.
export const sharedKeyRateLimiter = new PerKeyRateLimiter({
  maxRequests: 30,
  windowMs: 60_000,
});
