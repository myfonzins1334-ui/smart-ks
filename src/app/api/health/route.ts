import { NextResponse } from "next/server";
import { isPersistentDbConfigured } from "@/lib/store";

export async function GET() {
  const dbEnvKeys = Object.keys(process.env).filter((k) =>
    /KV|REDIS|UPSTASH|VERCEL_ENV|VERCEL_PROJECT/i.test(k)
  );
  return NextResponse.json({
    status: "ok",
    app: "Smart KS",
    version: "2.0.10",
    persistentDb: isPersistentDbConfigured(),
    dbEnvKeys,
    timestamp: new Date().toISOString(),
  });
}
