import { Channel, ContentKind, ParsedPlaylistResponse } from "./types";

function detectKind(url: string, group: string, name: string): ContentKind {
  const lowerUrl = url.toLowerCase();
  const lowerGroup = group.toLowerCase();
  const lowerName = name.toLowerCase();

  if (
    lowerUrl.includes("/series/") ||
    lowerGroup.includes("series") ||
    lowerGroup.includes("serial") ||
    /s\d{1,2}\s*e\d{1,2}/i.test(lowerName)
  ) {
    return "series";
  }

  if (
    lowerUrl.includes("/movie/") ||
    lowerUrl.endsWith(".mp4") ||
    lowerUrl.endsWith(".mkv") ||
    lowerUrl.endsWith(".avi") ||
    lowerGroup.includes("movie") ||
    lowerGroup.includes("film") ||
    lowerGroup.includes("vod")
  ) {
    return "movie";
  }

  return "live";
}

function extractAttr(line: string, attr: string): string | undefined {
  const regex = new RegExp(`${attr}="([^"]*)"`, "i");
  const match = line.match(regex);
  return match?.[1]?.trim() || undefined;
}

/**
 * Parses raw M3U / M3U8 text into structured channels and category groups.
 */
export function parseM3UText(rawText: string, maxChannels = 8000): ParsedPlaylistResponse {
  const lines = rawText.split(/\r?\n/);
  const channels: Channel[] = [];
  const groupSet = new Set<string>();

  let currentMeta: {
    name: string;
    logo?: string;
    group: string;
    tvgId?: string;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      const commaIdx = line.lastIndexOf(",");
      const rawName = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : "Unknown Channel";
      const tvgName = extractAttr(line, "tvg-name");
      const tvgLogo = extractAttr(line, "tvg-logo");
      const tvgId = extractAttr(line, "tvg-id");
      const groupTitle = extractAttr(line, "group-title") || "General";

      currentMeta = {
        name: rawName || tvgName || "Unknown Channel",
        logo: tvgLogo,
        group: groupTitle,
        tvgId,
      };
    } else if (!line.startsWith("#") && /^https?:\/\//i.test(line)) {
      const meta = currentMeta ?? {
        name: `Channel ${channels.length + 1}`,
        group: "General",
      };
      const kind = detectKind(line, meta.group, meta.name);
      groupSet.add(meta.group);

      channels.push({
        id: `ch-${channels.length + 1}`,
        name: meta.name,
        url: line,
        logo: meta.logo,
        group: meta.group,
        tvgId: meta.tvgId,
        kind,
      });

      currentMeta = null;
      if (channels.length >= maxChannels) break;
    }
  }

  const stats = {
    total: channels.length,
    live: channels.filter((c) => c.kind === "live").length,
    movies: channels.filter((c) => c.kind === "movie").length,
    series: channels.filter((c) => c.kind === "series").length,
  };

  return {
    channels,
    groups: Array.from(groupSet).sort((a, b) => a.localeCompare(b)),
    stats,
  };
}

/**
 * Builds a standard M3U URL from Xtream Codes credentials.
 */
export function buildXtreamM3UUrl(host: string, user: string, pass: string): string {
  const cleanHost = host.trim().replace(/\/+$/, "");
  const normalizedHost = /^https?:\/\//i.test(cleanHost) ? cleanHost : `http://${cleanHost}`;
  const params = new URLSearchParams({
    username: user.trim(),
    password: pass.trim(),
    type: "m3u_plus",
    output: "ts",
  });
  return `${normalizedHost}/get.php?${params.toString()}`;
}
