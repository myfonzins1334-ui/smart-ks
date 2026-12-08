import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/adminAuth";
import { normalizeInputHttpUrl } from "@/lib/m3u";
import {
  adminClearPin,
  adminClearPlaylists,
  adminDeleteDevice,
  adminUpsertDevicePlaylist,
} from "@/lib/store";
import type { PlaylistSourceType } from "@/lib/types";

interface AdminDeviceBody {
  action?: "assign_playlist" | "clear_pin" | "clear_playlists";
  target: string;
  name?: string;
  sourceType?: PlaylistSourceType;
  m3uUrl?: string;
  m3uText?: string;
  xtreamHost?: string;
  xtreamUser?: string;
  xtreamPass?: string;
  epgUrl?: string;
  pin?: string;
  clearPin?: boolean;
}

export async function POST(req: NextRequest) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as AdminDeviceBody;
    const target = body.target?.trim() ?? "";
    if (!target) {
      return NextResponse.json({ error: "Target MAC or pairing code is required." }, { status: 400 });
    }

    if (body.action === "clear_pin") {
      const updated = await adminClearPin(target);
      if (!updated) {
        return NextResponse.json({ error: "Device not found." }, { status: 404 });
      }
      return NextResponse.json({ ok: true, macAddress: updated.macAddress });
    }

    if (body.action === "clear_playlists") {
      const updated = await adminClearPlaylists(target);
      if (!updated) {
        return NextResponse.json({ error: "Device not found." }, { status: 404 });
      }
      return NextResponse.json({ ok: true, macAddress: updated.macAddress });
    }

    const sourceType: PlaylistSourceType = body.sourceType ?? "m3u_url";
    const normUrl = normalizeInputHttpUrl(body.m3uUrl ?? "");
    const normHost = normalizeInputHttpUrl(body.xtreamHost ?? "").replace(/\/+$/, "");
    const normEpg = normalizeInputHttpUrl(body.epgUrl ?? "");

    if (sourceType === "m3u_url" && !normUrl) {
      return NextResponse.json({ error: "Playlist URL is required." }, { status: 400 });
    }
    if (sourceType === "m3u_text" && !body.m3uText?.trim()) {
      return NextResponse.json({ error: "Playlist text is required." }, { status: 400 });
    }
    if (
      sourceType === "xtream" &&
      (!normHost || !body.xtreamUser?.trim() || !body.xtreamPass?.trim())
    ) {
      return NextResponse.json(
        { error: "Xtream Host, Username, and Password are required." },
        { status: 400 }
      );
    }

    const pinAction = body.clearPin
      ? { mode: "clear" as const }
      : body.pin && body.pin.trim().length >= 4
        ? { mode: "set" as const, pin: body.pin.trim() }
        : { mode: "keep" as const };

    const result = await adminUpsertDevicePlaylist(
      target,
      {
        name: body.name?.trim() || "Main Playlist",
        sourceType,
        m3uUrl: normUrl || undefined,
        m3uText: body.m3uText,
        xtreamHost: normHost || undefined,
        xtreamUser: body.xtreamUser?.trim(),
        xtreamPass: body.xtreamPass?.trim(),
        epgUrl: normEpg || undefined,
        saveOnline: true,
        detectEpg: true,
      },
      pinAction
    );

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      ok: true,
      macAddress: result.device.macAddress,
      pairingCode: result.device.pairingCode,
    });
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const mac = req.nextUrl.searchParams.get("mac");
  if (!mac) {
    return NextResponse.json({ error: "Missing mac parameter." }, { status: 400 });
  }

  const deleted = await adminDeleteDevice(mac);
  if (!deleted) {
    return NextResponse.json({ error: "Device not found." }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
