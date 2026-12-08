import { NextRequest, NextResponse } from "next/server";

export const maxDuration = 300;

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

function rewriteM3U8(
  manifest: string,
  baseUrl: string,
  proxyPrefix: string,
  ua?: string,
  ref?: string,
  cookie?: string
): string {
  const extra = new URLSearchParams();
  if (ua) extra.set("ua", ua);
  if (ref) extra.set("ref", ref);
  if (cookie) extra.set("ck", cookie);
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
        return line.replace(/URI="([^"]+)"/gi, (_m, uri) => `URI="${wrap(uri)}"`);
      }
      return wrap(trimmed);
    })
    .join("\n");
}

function collectSetCookies(headers: Headers, existing: string): string {
  const jar = new Map<string, string>();
  for (const part of existing.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) jar.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  const rawList =
    typeof (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie === "function"
      ? (headers as Headers & { getSetCookie: () => string[] }).getSetCookie()
      : headers.get("set-cookie")
        ? [headers.get("set-cookie") as string]
        : [];
  for (const item of rawList) {
    const pair = item.split(";")[0]?.trim() || "";
    const idx = pair.indexOf("=");
    if (idx > 0) jar.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function fetchWithRedirects(
  initialUrl: string,
  baseHeaders: Record<string, string>,
  signal: AbortSignal,
  method = "GET",
  initialCookie = ""
): Promise<{ response: Response; finalUrl: string; cookieJar: string }> {
  let currentUrl = initialUrl;
  let cookieJar = initialCookie;

  for (let hop = 0; hop < 6; hop++) {
    const parsed = new URL(currentUrl);
    if (isPrivateOrLoopbackHost(parsed.hostname)) {
      throw new Error("Disallowed redirect target host.");
    }

    const reqHeaders: Record<string, string> = { ...baseHeaders };
    if (cookieJar) reqHeaders["Cookie"] = cookieJar;

    const res = await fetch(currentUrl, {
      method,
      headers: reqHeaders,
      redirect: "manual",
      signal,
    });

    cookieJar = collectSetCookies(res.headers, cookieJar);

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      try {
        await res.body?.cancel();
      } catch {
        // ignore cancel error
      }
      if (!loc) return { response: res, finalUrl: currentUrl, cookieJar };
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    return { response: res, finalUrl: currentUrl, cookieJar };
  }

  throw new Error("Too many stream redirects.");
}

async function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new Error("Client aborted");
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Error("Client aborted"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Range, Content-Type",
    },
  });
}

export async function HEAD(req: NextRequest) {
  return handleProxy(req, "HEAD");
}

export async function GET(req: NextRequest) {
  return handleProxy(req, "GET");
}

async function handleProxy(req: NextRequest, method: "GET" | "HEAD") {
  const target = req.nextUrl.searchParams.get("url");
  const initialUa = req.nextUrl.searchParams.get("ua") || "IPTVSmartersPro";
  let effectiveUa = initialUa;
  const ref = req.nextUrl.searchParams.get("ref") || undefined;
  const incomingCookie = req.nextUrl.searchParams.get("ck") || "";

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
    "User-Agent": effectiveUa,
    Accept: "*/*",
  };
  if (ref) headers["Referer"] = ref;
  const range = req.headers.get("range");
  if (range) headers["Range"] = range;

  // Tie upstream lifecycle to both connect timeout AND client disconnect signal so
  // max_connections=1 IPTV slots close immediately when the viewer switches channels!
  const upstreamAbort = new AbortController();
  const connectTimeout = setTimeout(() => upstreamAbort.abort(), 14000);
  const onClientAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onClientAbort, { once: true });

  try {
    let { response: upstream, finalUrl, cookieJar } = await fetchWithRedirects(
      target,
      headers,
      upstreamAbort.signal,
      method,
      incomingCookie
    );

    // Single gentle 650ms grace retry on transient HTTP 458 (max_connections=1 slot closing during channel zap or MP4 Range seek)
    if (upstream.status === 458 && !req.signal.aborted) {
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore
      }
      await waitAbortable(650, upstreamAbort.signal);
      ({ response: upstream, finalUrl, cookieJar } = await fetchWithRedirects(
        target,
        headers,
        upstreamAbort.signal,
        method,
        incomingCookie
      ));
    } else if (
      (upstream.status === 403 || upstream.status === 406 || upstream.status === 451) &&
      !req.nextUrl.searchParams.get("ua") &&
      !req.signal.aborted
    ) {
      // Many public/CDN HLS servers reject IPTV player User-Agents with HTTP 403; retry once with standard browser UA
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore
      }
      effectiveUa =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
      const browserHeaders = { ...headers, "User-Agent": effectiveUa };
      ({ response: upstream, finalUrl, cookieJar } = await fetchWithRedirects(
        target,
        browserHeaders,
        upstreamAbort.signal,
        method,
        incomingCookie
      ));
    }

    clearTimeout(connectTimeout);

    if (!upstream.ok && upstream.status !== 206) {
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore
      }
      req.signal.removeEventListener("abort", onClientAbort);
      return NextResponse.json(
        { error: `Upstream stream returned HTTP ${upstream.status}` },
        {
          status: upstream.status,
          headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" },
        }
      );
    }

    const contentType = (upstream.headers.get("content-type") || "").toLowerCase();
    const looksLikeM3U8 =
      contentType.includes("mpegurl") ||
      finalUrl.toLowerCase().split("?")[0].endsWith(".m3u8") ||
      target.toLowerCase().split("?")[0].endsWith(".m3u8");

    if (method === "HEAD") {
      try {
        await upstream.body?.cancel();
      } catch {
        // ignore
      }
      req.signal.removeEventListener("abort", onClientAbort);
      const headHeaders = new Headers({
        "Content-Type": looksLikeM3U8 ? "application/vnd.apple.mpegurl" : contentType || "video/mp2t",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
        "Cache-Control": "no-store",
      });
      const cl = upstream.headers.get("content-length");
      if (cl) headHeaders.set("Content-Length", cl);
      const ar = upstream.headers.get("accept-ranges");
      if (ar && ar.toLowerCase() !== "none") {
        headHeaders.set("Accept-Ranges", "bytes");
      } else if (ar) {
        headHeaders.set("Accept-Ranges", ar);
      }
      return new NextResponse(null, { status: upstream.status, headers: headHeaders });
    }

    if (looksLikeM3U8) {
      const text = await upstream.text();
      req.signal.removeEventListener("abort", onClientAbort);
      if (text.trimStart().startsWith("#EXTM3U")) {
        const proxyPrefix = `${req.nextUrl.origin}/api/stream`;
        const rewritten = rewriteM3U8(text, finalUrl, proxyPrefix, effectiveUa, ref, cookieJar || undefined);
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
    respHeaders.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");
    respHeaders.set("Cache-Control", "no-store");
    respHeaders.set("X-Accel-Buffering", "no");
    const contentLength = upstream.headers.get("content-length");
    if (contentLength) respHeaders.set("Content-Length", contentLength);
    const contentRange = upstream.headers.get("content-range");
    if (contentRange) respHeaders.set("Content-Range", contentRange);
    const acceptRanges = upstream.headers.get("accept-ranges");
    if (acceptRanges && acceptRanges.toLowerCase() !== "none") {
      respHeaders.set("Accept-Ranges", "bytes");
    } else if (acceptRanges) {
      respHeaders.set("Accept-Ranges", acceptRanges);
    } else if (upstream.status === 206 || contentRange) {
      respHeaders.set("Accept-Ranges", "bytes");
    }

    // Safe ReadableStream wrapper prevents unhandled UND_ERR_SOCKET crashes on mid-stream drops
    const reader = upstream.body?.getReader();
    const safeBody = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (!reader) {
          controller.close();
          return;
        }
        try {
          const { done, value } = await reader.read();
          if (done) {
            req.signal.removeEventListener("abort", onClientAbort);
            controller.close();
            return;
          }
          controller.enqueue(value);
        } catch {
          req.signal.removeEventListener("abort", onClientAbort);
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      },
      async cancel() {
        req.signal.removeEventListener("abort", onClientAbort);
        upstreamAbort.abort();
        try {
          await reader?.cancel();
        } catch {
          // ignore
        }
      },
    });

    return new NextResponse(safeBody, {
      status: upstream.status,
      headers: respHeaders,
    });
  } catch (err) {
    clearTimeout(connectTimeout);
    req.signal.removeEventListener("abort", onClientAbort);
    const msg = err instanceof Error ? err.message : "Upstream stream error";
    return NextResponse.json(
      { error: msg },
      { status: 502, headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } }
    );
  }
}
