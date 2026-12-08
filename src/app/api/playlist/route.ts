import { NextRequest, NextResponse } from "next/server";
import { normalizeInputHttpUrl } from "@/lib/m3u";
import { deletePlaylistsForDevice, savePlaylistForDevice } from "@/lib/store";
import { PlaylistSourceType } from "@/lib/types";

interface SavePlaylistBody {
  target: string;
  name?: string;
  sourceType: PlaylistSourceType;
  m3uUrl?: string;
  m3uText?: string;
  xtreamHost?: string;
  xtreamUser?: string;
  xtreamPass?: string;
  epgUrl?: string;
  saveOnline?: boolean;
  detectEpg?: boolean;
  pin?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as SavePlaylistBody;
    if (!body.target || !body.sourceType) {
      return NextResponse.json(
        { error: "MAC Address and sourceType are required." },
        { status: 400 }
      );
    }

    const normM3uUrl = normalizeInputHttpUrl(body.m3uUrl ?? "");
    const normHost = normalizeInputHttpUrl(body.xtreamHost ?? "").replace(/\/+$/, "");
    const normEpgUrl = normalizeInputHttpUrl(body.epgUrl ?? "");

    if (body.sourceType === "m3u_url" && !normM3uUrl) {
      return NextResponse.json({ error: "Playlist URL is required." }, { status: 400 });
    }
    if (body.sourceType === "m3u_text" && !body.m3uText?.trim()) {
      return NextResponse.json({ error: "Playlist file/text is required." }, { status: 400 });
    }
    if (
      body.sourceType === "xtream" &&
      (!normHost || !body.xtreamUser?.trim() || !body.xtreamPass?.trim())
    ) {
      return NextResponse.json(
        { error: "Xtream Host, Username, and Password are required." },
        { status: 400 }
      );
    }

    const result = await savePlaylistForDevice(
      body.target,
      {
        name: body.name?.trim() || "Main Playlist",
        sourceType: body.sourceType,
        m3uUrl: normM3uUrl || undefined,
        m3uText: body.m3uText,
        xtreamHost: normHost || undefined,
        xtreamUser: body.xtreamUser?.trim(),
        xtreamPass: body.xtreamPass?.trim(),
        epgUrl: normEpgUrl || undefined,
        saveOnline: body.saveOnline ?? true,
        detectEpg: body.detectEpg ?? true,
      },
      body.pin
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      deviceId: result.device.deviceId,
      macAddress: result.device.macAddress,
      pairingCode: result.device.pairingCode,
      playlistsCount: result.device.playlists.length,
    });
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const target = req.nextUrl.searchParams.get("target");
  const pin = req.nextUrl.searchParams.get("pin") ?? undefined;
  if (!target) {
    return NextResponse.json({ error: "Missing MAC address." }, { status: 400 });
  }

  const result = await deletePlaylistsForDevice(target, pin);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json({ success: true });
}
