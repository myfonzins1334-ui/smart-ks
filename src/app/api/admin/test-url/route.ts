import { NextRequest, NextResponse } from "next/server";
import { getAdminSessionFromRequest } from "@/lib/adminAuth";
import {
  buildXtreamM3UUrl,
  normalizeInputHttpUrl,
  parseM3UText,
  upgradeM3uPlaylistUrl,
} from "@/lib/m3u";
import type { PlaylistSourceType } from "@/lib/types";

export const maxDuration = 45;

export async function POST(req: NextRequest) {
  const session = getAdminSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      sourceType?: PlaylistSourceType;
      m3uUrl?: string;
      xtreamHost?: string;
      xtreamUser?: string;
      xtreamPass?: string;
    };

    const rawTarget =
      body.sourceType === "xtream"
        ? buildXtreamM3UUrl(
            normalizeInputHttpUrl(body.xtreamHost ?? ""),
            body.xtreamUser ?? "",
            body.xtreamPass ?? ""
          )
        : normalizeInputHttpUrl(body.m3uUrl ?? "");

    if (!/^https?:\/\//i.test(rawTarget)) {
      return NextResponse.json({ error: "Valid M3U URL or Xtream credentials required." }, { status: 400 });
    }

    const effectiveUrl = upgradeM3uPlaylistUrl(rawTarget) || rawTarget;
    const t0 = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);

    try {
      const upstream = await fetch(effectiveUrl, {
        signal: controller.signal,
        redirect: "follow",
        headers: {
          "User-Agent": "IPTVSmartersPro",
          Accept: "*/*",
        },
      });
      const elapsedMs = Date.now() - t0;
      const serverHeader = upstream.headers.get("server") || "";

      if (!upstream.ok) {
        return NextResponse.json(
          {
            ok: false,
            testedUrl: effectiveUrl,
            httpStatus: upstream.status,
            server: serverHeader,
            region: process.env.VERCEL_REGION || "local",
            elapsedMs,
            error: `Upstream returned HTTP ${upstream.status}`,
          },
          { status: 200 }
        );
      }

      const text = await upstream.text();
      const parsed = parseM3UText(text, 25000, false);

      return NextResponse.json({
        ok: true,
        testedUrl: effectiveUrl,
        httpStatus: upstream.status,
        server: serverHeader,
        region: process.env.VERCEL_REGION || "local",
        elapsedMs,
        stats: parsed.stats,
        format: parsed.format,
        groupsCount: parsed.groups.length,
        detectedEpgUrl: parsed.detectedEpgUrl || null,
        sampleChannels: parsed.channels.slice(0, 5).map((c) => ({
          name: c.name,
          group: c.group,
          kind: c.kind,
          url: c.url,
        })),
      });
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    return NextResponse.json({
      ok: false,
      region: process.env.VERCEL_REGION || "local",
      error: err instanceof Error ? err.message : "Failed to fetch URL",
    });
  }
}
