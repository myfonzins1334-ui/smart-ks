import { NextResponse } from "next/server";

const REPO = "myfonzins1334-ui/smart-ks";
const FALLBACK_VERSION = "2.0.1";
const DEFAULT_NOTES =
  "Broadcast-stable IPTV playback: zero-stutter MPEG-TS/HLS buffering, auto HLS priority on Xtream, unlimited live desktop proxy & ExoPlayer stability.";

interface GitHubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GitHubRelease {
  tag_name: string;
  name?: string;
  body?: string;
  published_at?: string;
  assets?: GitHubAsset[];
}

function semverToCode(version: string): number {
  const parts = version
    .replace(/^v/i, "")
    .split(".")
    .map((n) => parseInt(n, 10) || 0);
  const major = parts[0] ?? 1;
  const minor = parts[1] ?? 0;
  const patch = parts[2] ?? 0;
  return major * 10000 + minor * 100 + patch;
}

export async function GET() {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=5`, {
      headers: {
        "User-Agent": "SmartKS-Updater/1.8",
        Accept: "application/vnd.github+json",
      },
      next: { revalidate: 60 },
    });

    if (!res.ok) {
      throw new Error(`GitHub API HTTP ${res.status}`);
    }

    const releases = (await res.json()) as GitHubRelease[];
    const latest = releases[0];
    const tag = latest?.tag_name || `v${FALLBACK_VERSION}`;
    const version = tag.replace(/^v/i, "");

    const allAssets: GitHubAsset[] = [];
    for (const rel of releases) {
      if (Array.isArray(rel.assets)) {
        for (const a of rel.assets) allAssets.push(a);
      }
    }

    const findUrl = (matcher: (name: string) => boolean) =>
      allAssets.find((a) => matcher(a.name.toLowerCase()))?.browser_download_url || null;

    const rawNotes = (latest?.body || "")
      .replace(/[#*_`>-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);

    return NextResponse.json(
      {
        app: "Smart KS",
        tag,
        version,
        versionCode: semverToCode(version),
        publishedAt: latest?.published_at || new Date().toISOString(),
        notes: rawNotes || DEFAULT_NOTES,
        downloads: {
          android: findUrl((n) => n.endsWith(".apk")),
          windows: findUrl((n) => n.endsWith(".exe")),
          macos_arm64: findUrl((n) => n.endsWith(".dmg") && (n.includes("arm64") || n.includes("apple"))),
          macos_x64: findUrl((n) => n.endsWith(".dmg") && n.includes("x64")),
          samsung: findUrl((n) => n.includes("samsung") && n.endsWith(".zip")),
          lg: findUrl((n) => n.includes("lg") && n.endsWith(".zip")),
        },
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      }
    );
  } catch {
    return NextResponse.json({
      app: "Smart KS",
      tag: `v${FALLBACK_VERSION}`,
      version: FALLBACK_VERSION,
      versionCode: semverToCode(FALLBACK_VERSION),
      publishedAt: new Date().toISOString(),
      notes: DEFAULT_NOTES,
      downloads: {},
    });
  }
}
