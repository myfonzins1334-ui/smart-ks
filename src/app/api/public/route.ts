import { NextRequest, NextResponse } from "next/server";
import { parseM3UText } from "@/lib/m3u";
import { PUBLIC_PACKS } from "@/lib/publicPacks";
import type { Channel } from "@/lib/types";

/**
 * Always-online official public Free-To-Air (FTA) fallback streams
 * in case upstream GitHub Pages mirrors are temporarily unreachable.
 */
const ALWAYS_ONLINE_FALLBACK: Channel[] = [
  {
    id: "fb-1",
    name: "Red Bull TV (Sports)",
    url: "https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8",
    group: "Sports",
    kind: "live",
  },
  {
    id: "fb-2",
    name: "DW English (News)",
    url: "https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8",
    group: "News",
    kind: "live",
  },
  {
    id: "fb-3",
    name: "France 24 English",
    url: "https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_5000.m3u8",
    group: "News",
    kind: "live",
  },
  {
    id: "fb-4",
    name: "Al Jazeera English",
    url: "https://live-hls-web-aje.getaj.net/AJE/index.m3u8",
    group: "News",
    kind: "live",
  },
  {
    id: "fb-5",
    name: "Euronews English",
    url: "https://euronews-euronews-world-1-au.samsung.wurl.tv/playlist.m3u8",
    group: "News",
    kind: "live",
  },
  {
    id: "fb-6",
    name: "NASA+ Public TV",
    url: "https://ntv1.akamaized.net/hls/live/2014075/NASA-NTV1-HLS/master.m3u8",
    group: "Documentary",
    kind: "live",
  },
];

async function fetchWithMirrors(relPath: string): Promise<{ text: string; mirror: string }> {
  const mirrors = [
    { name: "iptv-org-primary", url: `https://iptv-org.github.io/iptv/${relPath}` },
    {
      name: "iptv-org-cdn-backup",
      url: `https://raw.githubusercontent.com/iptv-org/iptv/gh-pages/${relPath}`,
    },
  ];

  for (const m of mirrors) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetch(m.url, {
        signal: controller.signal,
        headers: { "User-Agent": "SmartKS-Public/1.4" },
        next: { revalidate: 1800 },
      });
      clearTimeout(timeout);
      if (res.ok) {
        const text = await res.text();
        if (text.includes("#EXTINF")) {
          return { text, mirror: m.name };
        }
      }
    } catch {
      clearTimeout(timeout);
    }
  }
  throw new Error("All upstream mirrors unavailable");
}

export async function GET(req: NextRequest) {
  const packId = (req.nextUrl.searchParams.get("pack") || "albanian").toLowerCase();
  const pack = PUBLIC_PACKS.find((p) => p.id === packId) || PUBLIC_PACKS[0];

  try {
    const { text, mirror } = await fetchWithMirrors(pack.path);
    const parsed = parseM3UText(text, 2500);

    // Prioritize HTTPS channels first so playback succeeds immediately on all platforms
    parsed.channels.sort((a, b) => {
      const aHttps = a.url.startsWith("https://") ? 0 : 1;
      const bHttps = b.url.startsWith("https://") ? 0 : 1;
      return aHttps - bHttps;
    });

    return NextResponse.json(
      {
        pack: pack.id,
        label: pack.label,
        mirror,
        packs: PUBLIC_PACKS.map(({ id, label, category }) => ({ id, label, category })),
        ...parsed,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=86400",
        },
      }
    );
  } catch {
    return NextResponse.json(
      {
        pack: pack.id,
        label: pack.label,
        mirror: "builtin-fallback",
        packs: PUBLIC_PACKS.map(({ id, label, category }) => ({ id, label, category })),
        channels: ALWAYS_ONLINE_FALLBACK,
        groups: ["Documentary", "News", "Sports"],
        format: "m3u_plus",
        stats: {
          total: ALWAYS_ONLINE_FALLBACK.length,
          live: ALWAYS_ONLINE_FALLBACK.length,
          movies: 0,
          series: 0,
        },
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600",
        },
      }
    );
  }
}
