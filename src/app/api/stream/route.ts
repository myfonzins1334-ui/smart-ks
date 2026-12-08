import { NextRequest, NextResponse } from "next/server";

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h.endsWith(".local")) {
    return true;
  }
  if (/^(10\.|192\.168\.|169\.254\.|127\.)/.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function rewriteM3U8(manifest: string, baseUrl: string, proxyPrefix: string, ua?: string, ref?: string): string {
  const extra = new URLSearchParams();
  if (ua) extra.set("ua", ua);
  if (ref) extra.set("ref", ref);
  const extraStr = extra.toString() ? `&${extra.toString()}` : "";

  const wrap = (rawRef: string): string => {
    try {
      const resolved = new URL(rawRef.trim(), baseUrl).toString();
      return `${proxyPrefix}?url=${encodeURIComponent(resolved)}${extraStr}`;
    } catch {
      return rawRef;
    }
  };

  return manifest
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith("#")) {
        // Rewrite URI="..." inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${wrap(uri)}"`);
      }
      return wrap(trimmed);
    })
    .join("\n");
}

export async function GET(req: NextRequest) {
  const target = req.nextUrl.searchParams.get("url");
  const ua = req.nextUrl.searchParams.get("ua") || "VLC/3.0.20 LibVLC/3.0.20";
  const ref = req.nextUrl.searchParams.get("ref") || undefined;

  if (!target || !/^https?:\/\//i.test(target)) {
    return NextResponse.json({ error: "Invalid stream URL." }, { status: 400 });
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(target);
  } catch {
    return NextResponse.json({ error: "Malformed stream URL." }, { status: 400 });
  }

  if (isPrivateOrLoopbackHost(parsedUrl.hostname)) {
    return NextResponse.json({ error: "Disallowed target host." }, { status: 403 });
  }

  const headers: Record<string, string> = {
    "User-Agent": ua,
    Accept: "*/*",
  };
  if (ref) headers["Referer"] = ref;
  const range = req.headers.get("range");
  if (range) headers["Range"] = range;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const upstream = await fetch(target, {
      headers,
      redirect: "follow",
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json(
        { error: `Upstream stream returned HTTP ${upstream.status}` },
        { status: upstream.status }
      );
    }

    const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
    const finalUrl = upstream.url || target;
    const looksLikeM3U8 =
      contentType.includes("mpegurl") ||
      finalUrl.toLowerCase().includes(".m3u8");

    if (looksLikeM3U8) {
      const text = await upstream.text();
      if (text.trimStart().startsWith("#EXTM3U")) {
        const proxyPrefix = `${req.nextUrl.origin}/api/stream`;
        const rewritten = rewriteM3U8(text, finalUrl, proxyPrefix, ua, ref);
        return new NextResponse(rewritten, {
          status: 200,
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store",
          },
        });
      }
      return new NextResponse(text, {
        status: 200,
        headers: {
          "Content-Type": contentType || "application/octet-stream",
          "Access-Control-Allow-Origin": "*",
        },
      });
    }

    const respHeaders = new Headers();
    respHeaders.set("Content-Type", contentType || "video/mp2t");
    respHeaders.set("Access-Control-Allow-Origin", "*");
    respHeaders.set("Cache-Control", "no-store");
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) respHeaders.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) respHeaders.set("Content-Range", contentRange);
    const acceptRanges = upstream.headers.get("accept-ranges");
    if (acceptRanges) respHeaders.set("Accept-Ranges", acceptRanges);

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: respHeaders,
    });
  } catch (err) {
    clearTimeout(timeout);
    const msg = err instanceof Error ? err.message : "Upstream stream error";
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
