import { createHash } from "node:crypto";
import type { TmsWriteAction } from "./types";

/**
 * Recursively sorts object keys so equivalent payloads produce identical JSON.
 */
export function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (record[key] !== undefined) {
      sorted[key] = canonicalizeValue(record[key]);
    }
  }
  return sorted;
}

/**
 * Produces a deterministic Idempotency-Key from AWB + action + payload.
 * Reused unchanged across retries for the same logical write.
 */
export function buildIdempotencyKey(
  awb: string,
  action: TmsWriteAction,
  payload: unknown
): string {
  const canonicalPayload = JSON.stringify(canonicalizeValue(payload ?? {}));
  const input = `${awb.trim()}::${action}::${canonicalPayload}`;
  const digest = createHash("sha256").update(input).digest("hex");
  return `dlv-${action}-${digest.slice(0, 32)}`;
}
