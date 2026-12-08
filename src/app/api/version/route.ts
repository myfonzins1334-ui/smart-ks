import { NextResponse } from "next/server";

const REPO = "myfonzins1334-ui/smart-ks";
const FALLBACK_VERSION = "2.0.9";
const DEFAULT_NOTES =
  "Fixes instant channel switching after RTK on M3U & M3U Plus: TS-first zero-lock zapping, keyframe resync, HLS failover & HTTP 458 slot release recovery.";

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

    const findAsset = (matcher: (name: string) => boolean) =>
      allAssets.find((a) => matcher(a.name.toLowerCase()));
    const findUrl = (matcher: (name: string) => boolean) =>
      findAsset(matcher)?.browser_download_url || null;
    const findSize = (matcher: (name: string) => boolean) =>
      findAsset(matcher)?.size || null;

    const rawNotes = (latest?.body || "")
      .replace(/[#*_`>-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180);

    const matchAndroid = (n: string) => n.endsWith(".apk");
    const matchWin = (n: string) => n.endsWith(".exe");
    const matchMacArm = (n: string) =>
      (n.endsWith(".dmg") || (n.includes("macos") && n.endsWith(".zip"))) &&
      (n.includes("arm64") || n.includes("apple"));
    const matchMacX64 = (n: string) =>
      (n.endsWith(".dmg") || (n.includes("macos") && n.endsWith(".zip"))) && n.includes("x64");
    const matchSamsung = (n: string) => n.includes("samsung") && n.endsWith(".zip");
    const matchLg = (n: string) => n.includes("lg") && n.endsWith(".zip");

    return NextResponse.json(
      {
        app: "Smart KS",
        tag,
        version,
        versionCode: semverToCode(version),
        publishedAt: latest?.published_at || new Date().toISOString(),
        notes: rawNotes || DEFAULT_NOTES,
        downloads: {
          android: findUrl(matchAndroid),
          windows: findUrl(matchWin),
          macos_arm64: findUrl(matchMacArm),
          macos_x64: findUrl(matchMacX64),
          samsung: findUrl(matchSamsung),
          lg: findUrl(matchLg),
        },
        sizes: {
          android: findSize(matchAndroid),
          windows: findSize(matchWin),
          macos_arm64: findSize(matchMacArm),
          macos_x64: findSize(matchMacX64),
          samsung: findSize(matchSamsung),
          lg: findSize(matchLg),
        },
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
        },
      }
    );
  } catch {
    const baseDl = `https://github.com/${REPO}/releases/download/v${FALLBACK_VERSION}`;
    return NextResponse.json({
      app: "Smart KS",
      tag: `v${FALLBACK_VERSION}`,
      version: FALLBACK_VERSION,
      versionCode: semverToCode(FALLBACK_VERSION),
      publishedAt: new Date().toISOString(),
      notes: DEFAULT_NOTES,
      downloads: {
        android: `${baseDl}/Smart-KS-Android-TV-Box.apk`,
        windows: `${baseDl}/Smart-KS-Windows-Setup.exe`,
        macos_arm64: `${baseDl}/Smart-KS-macOS-arm64.dmg`,
        macos_x64: `${baseDl}/Smart-KS-macOS-x64.dmg`,
        samsung: `${baseDl}/smartks-samsung-tizen.zip`,
        lg: `${baseDl}/smartks-lg-webos.zip`,
      },
      sizes: {},
    });
  }
}
