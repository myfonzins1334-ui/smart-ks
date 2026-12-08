import type { Channel, ContentKind, ParsedPlaylistResponse } from "./types";

function isSeparatorTitle(name: string): boolean {
  const t = name.trim();
  if (!t) return false;
  // Matches non-playable provider divider rows like "====Shqiptare====", "--- SPORTS ---", "***** VIP *****"
  return /^[\s=\-*#•·_+~<>|]{3,}.*[\s=\-*#•·_+~<>|]{3,}$/.test(t);
}

export function normalizeInputHttpUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export async function decompressM3uTextBrowser(rawText: string): Promise<string> {
  if (!rawText.startsWith("gz:")) return rawText;
  if (typeof DecompressionStream === "undefined" || typeof atob !== "function") {
    throw new Error("Compressed playlist requires /api/m3u server decompression.");
  }
  const b64 = rawText.slice(3).trim();
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const stream = new Response(bytes).body?.pipeThrough(new DecompressionStream("gzip"));
  if (!stream) throw new Error("Failed to open gzip stream.");
  return await new Response(stream).text();
}

export function normalizeXtreamLiveUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    // Pattern: http://host:port/live/user/pass/12345 (missing .ts/.m3u8 triggers HTTP 512 on CDN PROXY SERVICE)
    const m = u.pathname.match(/^\/live\/([^/]+)\/([^/]+)\/(\d+)$/i);
    if (m) {
      return `${u.origin}/live/${m[1]}/${m[2]}/${m[3]}.ts${u.search}`;
    }
  } catch {
    // ignore
  }
  return rawUrl;
}

export function upgradeM3uPlaylistUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.pathname.toLowerCase().includes("get.php")) return null;
    const typeParam = parsed.searchParams.get("type")?.toLowerCase();
    let changed = false;
    if (!typeParam || typeParam === "m3u") {
      parsed.searchParams.set("type", "m3u_plus");
      changed = true;
    }
    if (!parsed.searchParams.get("output")) {
      parsed.searchParams.set("output", "ts");
      changed = true;
    }
    return changed ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function deriveXtreamHlsFallback(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    // Pattern 1: http://host:port/user/pass/12345  or  .../user/pass/12345.ts
    const m1 = u.pathname.match(/^\/([^/]+)\/([^/]+)\/(\d+)(?:\.ts)?$/i);
    if (m1 && !["live", "movie", "series"].includes(m1[1].toLowerCase())) {
      return `${u.origin}/live/${m1[1]}/${m1[2]}/${m1[3]}.m3u8${u.search}`;
    }
    // Pattern 2: http://host:port/live/user/pass/12345.ts (or without extension)
    const m2 = u.pathname.match(/^\/live\/([^/]+)\/([^/]+)\/(\d+)(?:\.ts)?$/i);
    if (m2) {
      return `${u.origin}/live/${m2[1]}/${m2[2]}/${m2[3]}.m3u8${u.search}`;
    }
  } catch {
    // ignore
  }
  return null;
}

function detectKind(url: string, group: string, name: string): ContentKind {
  const lowerUrl = url.toLowerCase();
  const lowerGroup = group.toLowerCase();
  const lowerName = name.toLowerCase();

  if (
    lowerUrl.includes("/series/") ||
    lowerGroup.includes("series") ||
    lowerGroup.includes("serial") ||
    lowerGroup.includes("shows") ||
    /\bs\d{1,2}\s*e\d{1,2}\b/i.test(lowerName)
  ) {
    return "series";
  }

  if (
    lowerUrl.includes("/movie/") ||
    lowerUrl.includes("/vod/") ||
    /\.(mp4|mkv|avi|mov|m4v|flv|wmv|webm)(\?|$)/i.test(lowerUrl) ||
    lowerGroup.includes("movie") ||
    lowerGroup.includes("film") ||
    lowerGroup.includes("vod") ||
    lowerGroup.includes("cinema")
  ) {
    return "movie";
  }

  return "live";
}

function parseAttributes(header: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s,]+))/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(header)) !== null) {
    const key = match[1].toLowerCase();
    const val = (match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (val) attrs[key] = val;
  }
  return attrs;
}

function splitPipeHeaders(rawUrl: string): {
  url: string;
  userAgent?: string;
  referer?: string;
} {
  const pipeIdx = rawUrl.indexOf("|");
  if (pipeIdx === -1) return { url: rawUrl };

  const url = rawUrl.slice(0, pipeIdx).trim();
  const paramStr = rawUrl.slice(pipeIdx + 1);
  let userAgent: string | undefined;
  let referer: string | undefined;

  for (const part of paramStr.split("&")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim().toLowerCase();
    const v = decodeURIComponent(part.slice(eq + 1).trim());
    if (k === "user-agent") userAgent = v;
    if (k === "referer" || k === "referrer") referer = v;
  }

  return { url, userAgent, referer };
}

/**
 * Full M3U & M3U_PLUS parser with automatic duplicate channel backup merging:
 * When the same channel appears multiple times with different server URLs,
 * extra URLs are attached as backupUrls[] (prioritizing HTTPS streams first)
 * so players can automatically fail over if a stream goes offline.
 */
export function parseM3UText(
  rawText: string,
  maxChannels = 25000,
  includeDerivedBackups = true
): ParsedPlaylistResponse {
  const lines = rawText.split(/\r?\n/);
  const channels: Channel[] = [];
  const channelByKey = new Map<string, Channel>();
  const groupSet = new Set<string>();

  let detectedEpgUrl: string | undefined;
  let isM3UPlus = false;

  let currentMeta: {
    name: string;
    logo?: string;
    group: string;
    tvgId?: string;
    channelNumber?: string;
    catchup?: string;
    catchupDays?: string;
    userAgent?: string;
    referer?: string;
  } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith("#EXTM3U")) {
      const headerAttrs = parseAttributes(line.slice(7));
      detectedEpgUrl =
        headerAttrs["url-tvg"] ||
        headerAttrs["x-tvg-url"] ||
        headerAttrs["tvg-url"] ||
        detectedEpgUrl;
      if (detectedEpgUrl) isM3UPlus = true;
      continue;
    }

    if (line.startsWith("#EXTINF:")) {
      let inQuotes = false;
      let quoteChar = "";
      let commaIdx = -1;
      for (let j = 8; j < line.length; j++) {
        const ch = line[j];
        if ((ch === '"' || ch === "'") && (!inQuotes || ch === quoteChar)) {
          inQuotes = !inQuotes;
          quoteChar = inQuotes ? ch : "";
        } else if (ch === "," && !inQuotes) {
          commaIdx = j;
          break;
        }
      }

      const attrSection = commaIdx !== -1 ? line.slice(8, commaIdx) : line.slice(8);
      const rawName = commaIdx !== -1 ? line.slice(commaIdx + 1).trim() : "";
      const attrs = parseAttributes(attrSection);

      if (attrs["group-title"] || attrs["tvg-logo"] || attrs["tvg-id"] || attrs["catchup"]) {
        isM3UPlus = true;
      }

      currentMeta = {
        name: rawName || attrs["tvg-name"] || "Unknown Channel",
        logo: attrs["tvg-logo"],
        group: attrs["group-title"] || "General",
        tvgId: attrs["tvg-id"],
        channelNumber: attrs["tvg-chno"] || attrs["chno"],
        catchup: attrs["catchup"],
        catchupDays: attrs["catchup-days"],
      };
      continue;
    }

    if (line.startsWith("#EXTGRP:")) {
      const grp = line.slice(8).trim();
      if (grp) {
        isM3UPlus = true;
        if (currentMeta) {
          currentMeta.group = grp;
        } else {
          currentMeta = { name: "", group: grp };
        }
      }
      continue;
    }

    if (line.startsWith("#EXTVLCOPT:")) {
      const opt = line.slice(11).trim();
      const eq = opt.indexOf("=");
      if (eq !== -1 && currentMeta) {
        const k = opt.slice(0, eq).trim().toLowerCase();
        const v = opt.slice(eq + 1).trim();
        if (k === "http-user-agent") currentMeta.userAgent = v;
        if (k === "http-referrer" || k === "http-referer") currentMeta.referer = v;
      }
      continue;
    }

    if (line.startsWith("#")) continue;

    if (/^(https?|rtmps?|rtsp|mms):\/\//i.test(line)) {
      const parsedUrl = splitPipeHeaders(line);
      parsedUrl.url = normalizeXtreamLiveUrl(parsedUrl.url);
      const meta = currentMeta ?? {
        name: `Channel ${channels.length + 1}`,
        group: "General",
      };
      const groupName = meta.group || "General";
      const displayName = meta.name || `Channel ${channels.length + 1}`;
      if (isSeparatorTitle(displayName)) {
        currentMeta = null;
        continue;
      }
      const kind = detectKind(parsedUrl.url, groupName, displayName);
      groupSet.add(groupName);

      // Deduplicate same channel name + group into automatic backupUrls[]
      const dedupeKey = `${groupName.toLowerCase()}::${displayName.toLowerCase()}`;
      const existing = channelByKey.get(dedupeKey);
      if (existing && existing.url !== parsedUrl.url) {
        const backups = existing.backupUrls ?? [];
        if (!backups.includes(parsedUrl.url) && backups.length < 4) {
          // Promote HTTPS stream to primary if current primary is HTTP
          if (existing.url.startsWith("http://") && parsedUrl.url.startsWith("https://")) {
            backups.unshift(existing.url);
            existing.url = parsedUrl.url;
          } else {
            backups.push(parsedUrl.url);
          }
          existing.backupUrls = backups;
        }
        currentMeta = null;
        continue;
      }

      const hlsFallback =
        includeDerivedBackups && kind === "live" ? deriveXtreamHlsFallback(parsedUrl.url) : null;
      const item: Channel = {
        id: `ch-${channels.length + 1}`,
        name: displayName,
        url: parsedUrl.url,
        backupUrls: hlsFallback && hlsFallback !== parsedUrl.url ? [hlsFallback] : undefined,
        logo: meta.logo,
        group: groupName,
        tvgId: meta.tvgId,
        channelNumber: meta.channelNumber,
        catchup: meta.catchup,
        catchupDays: meta.catchupDays,
        userAgent: meta.userAgent || parsedUrl.userAgent,
        referer: meta.referer || parsedUrl.referer,
        kind,
      };
      channels.push(item);
      channelByKey.set(dedupeKey, item);

      currentMeta = null;
      if (channels.length >= maxChannels) break;
    }
  }

  let live = 0;
  let movies = 0;
  let series = 0;
  for (let i = 0; i < channels.length; i++) {
    const k = channels[i].kind;
    if (k === "live") live++;
    else if (k === "movie") movies++;
    else series++;
  }

  return {
    channels,
    groups: Array.from(groupSet).sort((a, b) => a.localeCompare(b)),
    detectedEpgUrl,
    format: isM3UPlus ? "m3u_plus" : "m3u",
    stats: {
      total: channels.length,
      live,
      movies,
      series,
    },
  };
}

export function buildXtreamM3UUrl(host: string, user: string, pass: string): string {
  const cleanHost = host.trim().replace(/\/+$/, "");
  const normalizedHost = /^https?:\/\//i.test(cleanHost) ? cleanHost : `http://${cleanHost}`;
  const params = new URLSearchParams({
    username: user.trim(),
    password: pass.trim(),
    type: "m3u_plus",
    output: "m3u8",
  });
  return `${normalizedHost}/get.php?${params.toString()}`;
}
