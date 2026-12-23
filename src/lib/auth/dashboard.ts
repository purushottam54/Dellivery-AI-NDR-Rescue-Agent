import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const DASHBOARD_COOKIE_NAME = "dlv_ops_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function getDashboardSecret(): string | null {
  const pw = process.env.DASHBOARD_PASSWORD?.trim();
  return pw || null;
}

export function verifyDashboardPassword(input: string): boolean {
  const expected = getDashboardSecret();
  if (!expected) return false;
  const a = Buffer.from(input, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function signPayload(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret)
    .update(`dlv-ops:${payloadB64}`)
    .digest("hex");
}

export function createSessionToken(name: string): string {
  const secret = getDashboardSecret();
  if (!secret) {
    throw new Error("DASHBOARD_PASSWORD is not configured");
  }
  const payload = {
    name: name.trim() || "Ops Agent",
    exp: Date.now() + SESSION_TTL_MS,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const sig = signPayload(payloadB64, secret);
  return `${payloadB64}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined
): { name: string } | null {
  if (!token) return null;
  const secret = getDashboardSecret();
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigHex] = parts;

  const expectedSig = signPayload(payloadB64, secret);
  const a = Buffer.from(sigHex, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as { name?: string; exp?: number };
    if (!parsed.exp || parsed.exp < Date.now()) return null;
    return { name: parsed.name || "Ops Agent" };
  } catch {
    return null;
  }
}

export async function getDashboardSession(): Promise<{ name: string } | null> {
  const store = await cookies();
  const token = store.get(DASHBOARD_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}
