import { NextRequest, NextResponse } from "next/server";
import {
  createSessionToken,
  DASHBOARD_COOKIE_NAME,
  verifyDashboardPassword,
} from "@/lib/auth/dashboard";

export async function POST(req: NextRequest) {
  if (!process.env.DASHBOARD_PASSWORD?.trim()) {
    return NextResponse.json(
      { error: "DASHBOARD_PASSWORD is not configured in .env" },
      { status: 500 }
    );
  }

  let body: { password?: string; name?: string };
  try {
    body = (await req.json()) as { password?: string; name?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const password = typeof body.password === "string" ? body.password : "";
  const name = typeof body.name === "string" ? body.name.trim() : "Ops Agent";

  if (!verifyDashboardPassword(password)) {
    return NextResponse.json({ error: "Invalid password" }, { status: 401 });
  }

  const token = createSessionToken(name || "Ops Agent");
  const res = NextResponse.json({ ok: true, name: name || "Ops Agent" });
  res.cookies.set(DASHBOARD_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24,
  });
  return res;
}
