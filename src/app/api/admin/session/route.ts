import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest, isAdminConfigured } from "@/lib/adminAuth";

export async function GET(req: NextRequest) {
  const session = getAdminSessionFromRequest(req);
  return NextResponse.json(
    {
      authenticated: Boolean(session),
      email: session?.email ?? null,
      configured: isAdminConfigured(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
