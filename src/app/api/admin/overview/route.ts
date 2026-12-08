import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/adminAuth";
import { isPersistentDbConfigured, listAllDevices } from "@/lib/store";

export async function GET(req: NextRequest) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const allDevices = await listAllDevices();
  const formatted = allDevices.map((d) => ({
    deviceId: d.deviceId,
    macAddress: d.macAddress,
    pairingCode: d.pairingCode,
    hasPin: Boolean(d.pinHash),
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    playlists: d.playlists.map((p) => ({
      id: p.id,
      name: p.name,
      sourceType: p.sourceType,
      m3uUrl: p.m3uUrl,
      xtreamHost: p.xtreamHost,
      xtreamUser: p.xtreamUser,
      xtreamPass: p.xtreamPass,
      hasInlineText: Boolean(p.m3uText),
      inlineTextSize: p.m3uText?.length ?? 0,
      epgUrl: p.epgUrl,
      saveOnline: p.saveOnline,
      detectEpg: p.detectEpg,
      updatedAt: p.updatedAt,
    })),
  }));

  const withPlaylist = formatted.filter((d) => d.playlists.length > 0).length;
  const withPin = formatted.filter((d) => d.hasPin).length;

  return NextResponse.json(
    {
      adminEmail: session.email,
      stats: {
        totalDevices: formatted.length,
        activePlaylists: withPlaylist,
        pinProtected: withPin,
        persistentDb: isPersistentDbConfigured(),
        region: process.env.VERCEL_REGION || "local",
      },
      devices: formatted,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
