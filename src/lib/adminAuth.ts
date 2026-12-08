import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";

const SESSION_COOKIE = "smartks_admin_session";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FAILURES = 10;
const LOCK_WINDOW_MS = 10 * 60 * 1000;

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getSigningSecret(): string {
  return (
    process.env.ADMIN_SESSION_SECRET ||
    process.env.ADMIN_PASSWORD_HASH ||
    process.env.KV_REST_API_TOKEN ||
    ""
  );
}

export function isAdminConfigured(): boolean {
  return Boolean(
    process.env.ADMIN_EMAIL &&
      (process.env.ADMIN_PASSWORD_HASH || process.env.ADMIN_PASSWORD) &&
      getSigningSecret()
  );
}

export function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") || "unknown";
}

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now >= rec.resetAt) return { allowed: true };
  if (rec.count >= MAX_FAILURES) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now >= rec.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOCK_WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

export function clearLoginFailures(ip: string): void {
  loginAttempts.delete(ip);
}

export function verifyAdminCredentials(emailInput: string, passwordInput: string): boolean {
  const expectedEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const candidateEmail = emailInput.trim().toLowerCase();
  if (!expectedEmail || !candidateEmail || !passwordInput) return false;
  if (!safeEqualString(candidateEmail, expectedEmail)) return false;

  const storedHash = process.env.ADMIN_PASSWORD_HASH || "";
  if (storedHash.startsWith("scrypt:")) {
    const parts = storedHash.split(":");
    if (parts.length !== 3) return false;
    const [, salt, hexHash] = parts;
    if (!salt || !hexHash) return false;
    try {
      const derived = crypto.scryptSync(passwordInput, salt, 64);
      const expectedBuf = Buffer.from(hexHash, "hex");
      if (derived.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(derived, expectedBuf);
    } catch {
      return false;
    }
  }

  const plainFallback = process.env.ADMIN_PASSWORD || "";
  if (!plainFallback) return false;
  return safeEqualString(passwordInput, plainFallback);
}

export function signAdminSession(email: string): string {
  const secret = getSigningSecret();
  if (!secret) throw new Error("Admin session secret missing");
  const payloadObj = {
    email: email.trim().toLowerCase(),
    exp: Date.now() + SESSION_TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(payloadObj), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyAdminSessionToken(token?: string | null): { email: string } | null {
  const secret = getSigningSecret();
  if (!token || !secret) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payload || !sig) return null;

  const expectedSig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqualString(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      email?: string;
      exp?: number;
    };
    if (!parsed.email || typeof parsed.exp !== "number" || Date.now() > parsed.exp) {
      return null;
    }
    const configuredEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    if (configuredEmail && !safeEqualString(parsed.email.toLowerCase(), configuredEmail)) {
      return null;
    }
    return { email: parsed.email };
  } catch {
    return null;
  }
}

export function getAdminSessionFromRequest(req: NextRequest): { email: string } | null {
  const cookieVal = req.cookies.get(SESSION_COOKIE)?.value;
  return verifyAdminSessionToken(cookieVal);
}

export function attachAdminSessionCookie(res: NextResponse, token: string): void {
  res.cookies.set({
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function clearAdminSessionCookie(res: NextResponse): void {
  res.cookies.set({
    name: SESSION_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}
