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
        return NextResponse.json({ error: "Invalid playlist URL." }, { status: 400 });
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const res = await fetch(targetUrl, {
          signal: controller.signal,
          headers: {
            "User-Agent": "SmartKS-Player/1.0",
          },
        });
        if (!res.ok) {
          return NextResponse.json(
            { error: `Upstream playlist returned HTTP ${res.status}.` },
            { status: 502 }
          );
        }
        rawM3U = await res.text();
      } finally {
        clearTimeout(timeout);
      }
    }

    if (!rawM3U.trim()) {
      return NextResponse.json({ error: "Playlist is empty." }, { status: 400 });
    }

    const parsed = parseM3UText(rawM3U);
    return NextResponse.json(parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to parse playlist.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
