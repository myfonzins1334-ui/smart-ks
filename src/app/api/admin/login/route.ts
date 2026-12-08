import { NextRequest, NextResponse } from "next/server";
import {
  attachAdminSessionCookie,
  checkLoginRateLimit,
  clearLoginFailures,
  getClientIp,
  isAdminConfigured,
  recordLoginFailure,
  signAdminSession,
  verifyAdminCredentials,
} from "@/lib/adminAuth";

export async function POST(req: NextRequest) {
  if (!isAdminConfigured()) {
    return NextResponse.json(
      { error: "Admin authentication is not configured on the server." },
      { status: 503 }
    );
  }

  const ip = getClientIp(req);
  const limit = checkLoginRateLimit(ip);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many failed attempts. Retry in ${limit.retryAfterSec ?? 60}s.` },
      { status: 429 }
    );
  }

  try {
    const body = (await req.json()) as { email?: string; password?: string };
    const email = body.email ?? "";
    const password = body.password ?? "";

    if (!verifyAdminCredentials(email, password)) {
      recordLoginFailure(ip);
      return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
    }

    clearLoginFailures(ip);
    const normalizedEmail = email.trim().toLowerCase();
    const token = signAdminSession(normalizedEmail);
    const res = NextResponse.json({ ok: true, email: normalizedEmail });
    attachAdminSessionCookie(res, token);
    return res;
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }
}
