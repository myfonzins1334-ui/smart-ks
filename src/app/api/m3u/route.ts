import { NextRequest, NextResponse } from "next/server";
import { buildXtreamM3UUrl, parseM3UText } from "@/lib/m3u";
import { PlaylistSourceType } from "@/lib/types";

interface ParseRequestBody {
  sourceType: PlaylistSourceType;
  m3uUrl?: string;
  m3uText?: string;
  xtreamHost?: string;
  xtreamUser?: string;
  xtreamPass?: string;
  maxChannels?: number;
}

async function fetchPlaylistWithFallback(targetUrl: string): Promise<string> {
  const userAgents = [
    "SmartKS-Player/1.1 (Linux; Android TV)",
    "VLC/3.0.20 LibVLC/3.0.20",
    "Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36",
  ];

  let lastStatus = 0;
  for (const ua of userAgents) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const res = await fetch(targetUrl, {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "User-Agent": ua,
          Accept: "*/*",
        },
      });
      if (res.ok) {
        return await res.text();
      }
      lastStatus = res.status;
      if (res.status !== 403 && res.status !== 406 && res.status !== 451) {
        break;
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error(`Upstream playlist returned HTTP ${lastStatus || 502}.`);
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as ParseRequestBody;
    let rawM3U = "";

    if (body.sourceType === "m3u_text") {
      rawM3U = body.m3uText ?? "";
    } else {
      const targetUrl =
        body.sourceType === "xtream"
          ? buildXtreamM3UUrl(body.xtreamHost ?? "", body.xtreamUser ?? "", body.xtreamPass ?? "")
          : body.m3uUrl?.trim() ?? "";

      if (!/^https?:\/\//i.test(targetUrl)) {
        return NextResponse.json({ error: "Invalid M3U / M3U Plus URL." }, { status: 400 });
      }

      rawM3U = await fetchPlaylistWithFallback(targetUrl);
    }

    if (!rawM3U.trim()) {
      return NextResponse.json({ error: "Playlist is empty." }, { status: 400 });
    }

    const limit = Math.min(Math.max(body.maxChannels ?? 25000, 100), 50000);
    const parsed = parseM3UText(rawM3U, limit);
    return NextResponse.json(parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to parse M3U / M3U Plus playlist.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
