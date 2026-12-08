import { NextRequest, NextResponse } from "next/server";
import { createOrGetDevice, getDeviceByCodeOrId, isPersistentDbConfigured } from "@/lib/store";

export async function GET(req: NextRequest) {
  const mac = req.nextUrl.searchParams.get("mac");
  const code = req.nextUrl.searchParams.get("code");
  const deviceId = req.nextUrl.searchParams.get("deviceId");
  const lookup = mac || code || deviceId;

  if (!lookup) {
    return NextResponse.json({ error: "Missing mac, code, or deviceId parameter." }, { status: 400 });
  }

  const device = await getDeviceByCodeOrId(lookup);
  if (!device) {
    return NextResponse.json({ error: "Device / MAC address not found." }, { status: 404 });
  }

  return NextResponse.json({
    deviceId: device.deviceId,
    macAddress: device.macAddress,
    pairingCode: device.pairingCode,
    hasPin: Boolean(device.pinHash),
    playlists: device.playlists,
    updatedAt: device.updatedAt,
    persistentDb: isPersistentDbConfigured(),
  });
}

export async function POST(req: NextRequest) {
  let body: { deviceId?: string; mac?: string } = {};
  try {
    body = await req.json();
  } catch {
    // Allow empty body to generate a fresh MAC address & deviceId
  }

  const device = await createOrGetDevice(body.mac || body.deviceId);
  return NextResponse.json({
    deviceId: device.deviceId,
    macAddress: device.macAddress,
    pairingCode: device.pairingCode,
    hasPin: Boolean(device.pinHash),
    playlists: device.playlists,
    updatedAt: device.updatedAt,
    persistentDb: isPersistentDbConfigured(),
  });
}
