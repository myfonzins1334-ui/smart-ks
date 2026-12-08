import { NextRequest, NextResponse } from "next/server";
import { buildXtreamM3UUrl, parseM3UText } from "@/lib/m3u";
import { PlaylistSourceType } from "@/lib/types";

export const maxDuration = 60;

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
    "IPTVSmartersPro",
    "SmartKS-Player/1.8 (Linux; Android TV)",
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
      if (res.status === 458 || res.status === 459) {
        lastStatus = res.status;
        // Single gentle retry once (never loop multiple User-Agents on 458/459 IP locks)
        await new Promise((r) => setTimeout(r, 700));
        const retryRes = await fetch(targetUrl, {
          redirect: "follow",
          headers: { "User-Agent": ua, Accept: "*/*" },
        });
        if (retryRes.ok) {
          return await retryRes.text();
        }
        lastStatus = retryRes.status;
        break;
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

function getUpgradedM3UPlusUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.pathname.toLowerCase().includes("get.php")) return null;
    const typeParam = parsed.searchParams.get("type")?.toLowerCase();
    if (typeParam === "m3u") {
      parsed.searchParams.set("type", "m3u_plus");
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return null;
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

      const upgradedUrl =
        body.sourceType === "m3u_url" ? getUpgradedM3UPlusUrl(targetUrl) : null;
      if (upgradedUrl) {
        try {
          const plusText = await fetchPlaylistWithFallback(upgradedUrl);
          if (plusText.includes("#EXTM3U") || plusText.includes("#EXTINF")) {
            rawM3U = plusText;
          }
        } catch (upErr) {
          const msg = upErr instanceof Error ? upErr.message : "";
          if (/\bHTTP\s+(401|403|458|459)\b/.test(msg)) {
            throw upErr;
          }
          // Fall back to original URL only on non-auth/lock errors
        }
      }
      if (!rawM3U) {
        rawM3U = await fetchPlaylistWithFallback(targetUrl);
      }
    }

    if (!rawM3U.trim()) {
      return NextResponse.json({ error: "Playlist is empty." }, { status: 400 });
    }

    const limit = Math.min(Math.max(body.maxChannels ?? 25000, 100), 50000);
    // Omit derived backups from server JSON; client derives Xtream mirrors cleanly (prevents >4.5MB 413 on Vercel!)
    const parsed = parseM3UText(rawM3U, limit, false);
    if (JSON.stringify(parsed).length > 3_900_000) {
      for (const ch of parsed.channels) {
        delete ch.logo;
        delete ch.tvgId;
        delete ch.channelNumber;
      }
      while (parsed.channels.length > 500 && JSON.stringify(parsed).length > 4_000_000) {
        parsed.channels.length = Math.floor(parsed.channels.length * 0.8);
      }
      parsed.stats.total = parsed.channels.length;
    }
    return NextResponse.json(parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to parse M3U / M3U Plus playlist.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
