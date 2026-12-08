"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { deriveXtreamHlsFallback, normalizeXtreamLiveUrl } from "@/lib/m3u";
import { FfmpegWasmPlayer } from "@/lib/wasmPlayer";
import { AlertCircle, Maximize2, Pause, Play, SkipForward, Volume2, VolumeX } from "lucide-react";

const WASM_PREFERRED_STREAMS = new Set<string>();

export type QualityMode = "efficient" | "saver" | "max";
export type StreamFormatMode = "auto" | "hls" | "ts";
export type AspectMode = "fit" | "fill" | "zoom";

interface VideoPlayerProps {
  url: string;
  backupUrls?: string[];
  title: string;
  group?: string;
  userAgent?: string;
  referer?: string;
  qualityMode?: QualityMode;
  streamFormat?: StreamFormatMode;
  aspectMode?: AspectMode;
  autoSkipBroken?: boolean;
  onNextChannel?: () => void;
}

function rewriteXtreamFormat(rawUrl: string, format: StreamFormatMode): string {
  const safeRaw = normalizeXtreamLiveUrl(rawUrl);
  if (format === "auto" || !safeRaw) return safeRaw;
  try {
    const u = new URL(safeRaw);
    const mLive = u.pathname.match(/^\/live\/([^/]+)\/([^/]+)\/(\d+)(?:\.(ts|m3u8))?$/i);
    if (mLive) {
      return format === "hls"
        ? `${u.origin}/live/${mLive[1]}/${mLive[2]}/${mLive[3]}.m3u8${u.search}`
        : `${u.origin}/live/${mLive[1]}/${mLive[2]}/${mLive[3]}.ts${u.search}`;
    }
    const mRoot = u.pathname.match(/^\/([^/]+)\/([^/]+)\/(\d+)(?:\.ts)?$/i);
    if (mRoot && !["live", "movie", "series"].includes(mRoot[1].toLowerCase())) {
      return format === "hls"
        ? `${u.origin}/live/${mRoot[1]}/${mRoot[2]}/${mRoot[3]}.m3u8${u.search}`
        : `${u.origin}/${mRoot[1]}/${mRoot[2]}/${mRoot[3]}${u.search}`;
    }
  } catch {
    // ignore
  }
  return safeRaw;
}

interface MpegtsPlayerLike {
  attachMediaElement: (el: HTMLMediaElement) => void;
  load: () => void;
  play: () => Promise<void> | void;
  pause: () => void;
  unload: () => void;
  detachMediaElement: () => void;
  destroy: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
}

// Cache mpegts.js dynamic import so zapping between raw .ts / Xtream channels has 0ms import delay
let mpegtsModPromise: Promise<typeof import("mpegts.js")> | null = null;
function getMpegtsModule() {
  if (!mpegtsModPromise) {
    mpegtsModPromise = import("mpegts.js");
  }
  return mpegtsModPromise;
}

function buildCloudStreamUrl(
  rawUrl: string,
  userAgent?: string,
  referer?: string
): string {
  const params = new URLSearchParams({ url: rawUrl });
  if (userAgent) params.set("ua", userAgent);
  if (referer) params.set("ref", referer);
  return `${window.location.origin}/api/stream?${params.toString()}`;
}

function buildProxiedUrl(
  rawUrl: string,
  userAgent?: string,
  referer?: string
): { url: string; via: "desktop" | "cloud" | "direct" } {
  const desktop = typeof window !== "undefined" ? window.smartKsDesktop : undefined;
  const params = new URLSearchParams({ url: rawUrl });
  if (userAgent) params.set("ua", userAgent);
  if (referer) params.set("ref", referer);

  // Desktop App (MacBook / Windows): direct local proxy = 0 server bandwidth, 0 CORS!
  if (desktop?.proxyBaseUrl) {
    return {
      url: `${desktop.proxyBaseUrl}/stream?${params.toString()}`,
      via: "desktop",
    };
  }

  // Web Browser: proxy only http:// streams on https:// pages to avoid Mixed Content blocks
  const isHttpsPage =
    typeof window !== "undefined" && window.location.protocol === "https:";
  if (isHttpsPage && rawUrl.toLowerCase().startsWith("http://")) {
    return {
      url: buildCloudStreamUrl(rawUrl, userAgent, referer),
      via: "cloud",
    };
  }

  // HTTPS streams connect 100% directly from client TV/browser to provider CDN (scales infinitely!)
  return { url: rawUrl, via: "direct" };
}

function isSafariBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Electron/i.test(ua);
}

function isLikelyM3u8Url(rawUrl: string): boolean {
  return rawUrl.toLowerCase().split("?")[0].endsWith(".m3u8");
}

function looksLikeRawMpegTs(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase().split("?")[0];
  if (lower.endsWith(".ts")) return true;
  if (lower.endsWith(".m3u8") || /\.(mp4|mkv|webm|mov|m4v)$/.test(lower)) return false;
  if (/\/live\/[^/]+\/[^/]+\/\d+$/i.test(lower) || /\/[^/]+\/[^/]+\/\d+$/i.test(lower)) {
    return true;
  }
  return false;
}

function getLevelFps(lvl: { frameRate?: number; attrs?: Record<string, string> }): number {
  if (typeof lvl.frameRate === "number" && lvl.frameRate > 0) return lvl.frameRate;
  const raw = lvl.attrs?.["FRAME-RATE"];
  const parsed = raw ? parseFloat(raw) : 0;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function isVideoCodecPlayable(videoCodec?: string): boolean {
  if (
    !videoCodec ||
    typeof MediaSource === "undefined" ||
    typeof MediaSource.isTypeSupported !== "function"
  ) {
    return true;
  }
  return MediaSource.isTypeSupported(`video/mp4; codecs="${videoCodec}"`);
}

function createMpegtsConfig(useWorker: boolean) {
  return {
    enableWorker: useWorker,
    enableStashBuffer: true, // Absorbs 15-30 Mbps 60fps IPTV bursts cleanly (zero stutter)
    stashInitialSize: 1024 * 1024,
    lazyLoad: false,
    deferLoadAfterSourceOpen: false,
    fixAudioTimestampGap: true,
    liveBufferLatencyChasing: false, // Never forcibly seeks/jumps mid-playback
    liveSync: true,
    liveSyncTargetLatency: 9.0, // Matches rolling IPTV burst buffer so rate stays locked at 1.0x
    liveSyncMaxLatency: 18.0,
    liveSyncPlaybackRate: 1.01, // Gentle 1% catch-up preserves native 60Hz/50Hz frame cadence
    autoCleanupSourceBuffer: true,
    autoCleanupMaxBackwardDuration: 28,
    autoCleanupMinBackwardDuration: 14,
  };
}

function createHlsConfig(mode: QualityMode): Partial<ConstructorParameters<typeof Hls>[0]> {
  return {
    autoStartLoad: false,
    enableWorker: !isSafariBrowser(),
    lowLatencyMode: false, // Standard IPTV HLS stability: prevents 404/underrun micro-stutters
    startFragPrefetch: false, // Prevents downloading 2 segments concurrently on max_connections=1 IPTV lines!
    startLevel: mode === "saver" ? 0 : -1,
    capLevelToPlayerSize: mode === "saver",
    abrEwmaDefaultEstimate:
      mode === "saver" ? 1_200_000 : mode === "max" ? 12_000_000 : 8_000_000,
    abrBandWidthFactor: 0.85,
    abrBandWidthUpFactor: 0.72,
    maxBufferLength: 24,
    maxMaxBufferLength: 48,
    maxBufferSize: 100 * 1000 * 1000, // 100 MB buffer handles 4K / 60fps streams without truncation
    backBufferLength: 10,
    liveSyncDurationCount: 2, // Fast 1-2 segment startup cushion without 40s zapping stall
    liveMaxLatencyDurationCount: 6,
    maxLiveSyncPlaybackRate: 1.01, // Clean 60Hz VSync lock without micro-judder
    highBufferWatchdogPeriod: 2,
    maxBufferHole: 1.2, // Steps cleanly over IPTV PTS timestamp gaps
    maxStarvationDelay: 4,
    maxLoadingDelay: 4,
    nudgeOffset: 0.25,
    nudgeMaxRetry: 15,
    fragLoadingTimeOut: 22000,
    manifestLoadingTimeOut: 14000,
    levelLoadingTimeOut: 14000,
    fragLoadingMaxRetry: 2,
    manifestLoadingMaxRetry: 1,
  };
}

function startHlsAtSafeBoundary(
  instance: Hls,
  levels: Array<{
    details?: {
      live?: boolean;
      averagetargetduration?: number;
      targetduration?: number;
      fragments?: Array<{ start: number }>;
    } | null;
  }>,
  chosenLevelIdx: number
) {
  const lvl = levels[chosenLevelIdx >= 0 ? chosenLevelIdx : 0];
  const details = lvl?.details;
  const frags = details?.fragments;
  const segDur = details?.averagetargetduration || details?.targetduration || 0;
  let startPos = -1;
  if (details?.live && frags && frags.length >= 2 && segDur >= 6) {
    // Align 1 complete segment behind live edge (cuts zapping wait in half vs -4 & avoids stale 403 segments)
    startPos = frags[Math.max(0, frags.length - 2)].start;
  }
  instance.startLoad(startPos);
}

/**
 * Selects the optimal HLS variant index:
 * - "max": Highest resolution (4K > 1080p > 720p), prioritizing 50/60fps & highest bitrate.
 * - "efficient": Max resolution supported by the screen (up to 4K), preferring 50/60fps at clean bitrate.
 * - "saver": Best variant <= 720p with lowest bitrate (ideal for slow Wi-Fi / low data).
 */
function pickOptimalLevel(
  levels: Array<{
    height?: number;
    width?: number;
    bitrate?: number;
    frameRate?: number;
    videoCodec?: string;
    attrs?: Record<string, string>;
  }>,
  mode: QualityMode,
  displayHeight: number
): number {
  if (!levels || levels.length <= 1) return -1;

  const playableIndices = levels
    .map((lvl, idx) => (isVideoCodecPlayable(lvl.videoCodec) ? idx : -1))
    .filter((idx) => idx >= 0);
  const candidates = playableIndices.length > 0 ? playableIndices : levels.map((_, i) => i);

  if (mode === "max") {
    let bestIdx = candidates[0];
    for (let k = 1; k < candidates.length; k++) {
      const i = candidates[k];
      const a = levels[i];
      const b = levels[bestIdx];
      const hDiff = (a.height || 0) - (b.height || 0);
      if (hDiff > 0) {
        bestIdx = i;
      } else if (hDiff === 0) {
        const fpsA = getLevelFps(a);
        const fpsB = getLevelFps(b);
        const highFpsA = fpsA >= 48 ? 1 : 0;
        const highFpsB = fpsB >= 48 ? 1 : 0;
        if (highFpsA > highFpsB) {
          bestIdx = i;
        } else if (highFpsA === highFpsB) {
          if (fpsA > fpsB + 1 || (Math.abs(fpsA - fpsB) <= 1 && (a.bitrate || 0) > (b.bitrate || 0))) {
            bestIdx = i;
          }
        }
      }
    }
    return bestIdx;
  }

  const maxAllowedHeight =
    mode === "saver" ? 720 : Math.max(1080, Math.min(2160, displayHeight || 2160));

  // Find the highest resolution within the screen's physical limit
  let targetHeight = 0;
  for (const i of candidates) {
    const h = levels[i].height || 0;
    if (h > targetHeight && h <= maxAllowedHeight) {
      targetHeight = h;
    }
  }

  if (targetHeight === 0) return candidates[0]; // Fallback to lowest available

  // Among all streams at targetHeight, keep high-FPS (50/60fps) if available, with lowest clean bitrate
  const hasHighFpsAtTarget = candidates.some(
    (i) => (levels[i].height || 0) === targetHeight && getLevelFps(levels[i]) >= 48
  );
  let bestIdx = -1;
  let lowestBitrate = Infinity;
  for (const i of candidates) {
    const lvl = levels[i];
    if ((lvl.height || 0) === targetHeight) {
      if (hasHighFpsAtTarget && getLevelFps(lvl) < 48) continue;
      const br = lvl.bitrate || Infinity;
      if (br < lowestBitrate) {
        lowestBitrate = br;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

export function VideoPlayer({
  url,
  backupUrls,
  title,
  group,
  userAgent,
  referer,
  qualityMode = "max",
  streamFormat = "auto",
  aspectMode = "fit",
  autoSkipBroken = false,
  onNextChannel,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wasmPlayerRef = useRef<FfmpegWasmPlayer | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hasMountedStreamRef = useRef(false);
  const [statusForUrl, setStatusForUrl] = useState<{
    key: string;
    error: string | null;
    notice: string | null;
    streamBadge: string | null;
  }>({ key: "", error: null, notice: null, streamBadge: null });
  const [wasmState, setWasmState] = useState<{
    key: string;
    active: boolean;
    paused: boolean;
    mode: "live-ts" | "hls-ts" | "vod";
    currentSec: number;
    durationSec: number;
  }>({ key: "", active: false, paused: false, mode: "live-ts", currentSec: 0, durationSec: 0 });
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);

  const wasmActive = wasmState.key === url && wasmState.active;

  const candidates = useMemo(() => {
    const normalizedUrl = normalizeXtreamLiveUrl(url);
    const derivedHls = deriveXtreamHlsFallback(normalizedUrl);
    const rawBackups = backupUrls ?? [];
    const backups =
      derivedHls && !rawBackups.includes(derivedHls) ? [...rawBackups, derivedHls] : rawBackups;
    if (streamFormat === "auto" && looksLikeRawMpegTs(normalizedUrl)) {
      const hlsMirror = backups.find((u) => u.toLowerCase().includes(".m3u8"));
      if (isSafariBrowser() && hlsMirror) {
        // Safari plays native AVFoundation HLS cleanly
        return Array.from(new Set([hlsMirror, normalizedUrl, ...backups].filter(Boolean)));
      }
      // Chromium / Brave / Edge / Desktop Electron: try raw .ts first because closing a TS socket releases
      // max_connections=1 slots immediately (<600ms vs 20s HLS session locks!), keeping .m3u8 right behind as failover.
      return Array.from(new Set([normalizedUrl, ...backups].filter(Boolean)));
    }
    const primary = rewriteXtreamFormat(normalizedUrl, streamFormat);
    const list = [primary, normalizedUrl, ...backups].filter(Boolean);
    return Array.from(new Set(list));
  }, [url, backupUrls, streamFormat]);

  const activeError = statusForUrl.key === url ? statusForUrl.error : null;
  const activeNotice = statusForUrl.key === url ? statusForUrl.notice : null;
  const streamBadge = statusForUrl.key === url ? statusForUrl.streamBadge : null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || candidates.length === 0) return;

    let cancelled = false;
    let hls: Hls | null = null;
    let mpegtsPlayer: MpegtsPlayerLike | null = null;
    let wasmDelayTimer: ReturnType<typeof setTimeout> | null = null;
    let vodAudioCheckTimer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let skipTimer: ReturnType<typeof setTimeout> | null = null;
    let zapSettleTimer: ReturnType<typeof setTimeout> | null = null;
    let stallInterval: ReturnType<typeof setInterval> | null = null;
    let fpsTimer: ReturnType<typeof setTimeout> | null = null;
    let lastHttpErrorCode = 0;
    const lockedTargets = new Set<string>();

    const tryAutoPlay = (playPromise?: Promise<void> | void) => {
      if (playPromise && typeof (playPromise as Promise<void>).catch === "function") {
        (playPromise as Promise<void>).catch(() => {
          if (cancelled || video.muted) return;
          video.muted = true;
          setMuted(true);
          video.play().catch(() => {});
        });
      }
    };

    window.smartKsDesktop?.setPlaybackActive?.(true);

    const scheduleFpsProbe = () => {
      if (fpsTimer) clearTimeout(fpsTimer);
      fpsTimer = setTimeout(() => {
        if (cancelled || video.paused || !video.videoHeight) return;
        const q1 = video.getVideoPlaybackQuality?.();
        const t1 = performance.now();
        const f1 = q1?.totalVideoFrames ?? 0;
        fpsTimer = setTimeout(() => {
          if (cancelled || video.paused || !video.videoHeight) return;
          const q2 = video.getVideoPlaybackQuality?.();
          const dt = performance.now() - t1;
          const f2 = q2?.totalVideoFrames ?? 0;
          const measuredFps = dt > 500 && f2 > f1 ? Math.round(((f2 - f1) * 1000) / dt) : 0;
          const fpsTag =
            measuredFps >= 48
              ? `${measuredFps >= 55 ? 60 : 50}fps`
              : measuredFps >= 20
                ? `${measuredFps}fps`
                : "";
          const resLabel = video.videoHeight >= 2000 ? `4K ${video.videoHeight}p` : `${video.videoHeight}p`;
          setStatusForUrl((prev) => {
            if (prev.key !== url) return prev;
            const hasBitrate = prev.streamBadge?.includes("Mbps");
            if (hasBitrate && fpsTag && !prev.streamBadge?.includes("fps")) {
              return { ...prev, streamBadge: prev.streamBadge!.replace(" · Stable", ` · ${fpsTag}`) };
            }
            if (!prev.streamBadge) {
              return { ...prev, streamBadge: fpsTag ? `${resLabel} · ${fpsTag}` : resLabel };
            }
            return prev;
          });
        }, 2000);
      }, 1500);
    };

    const cleanupPlayers = () => {
      video.onerror = null;
      if (wasmDelayTimer) {
        clearTimeout(wasmDelayTimer);
        wasmDelayTimer = null;
      }
      if (vodAudioCheckTimer) {
        clearTimeout(vodAudioCheckTimer);
        vodAudioCheckTimer = null;
      }
      if (wasmPlayerRef.current) {
        try {
          wasmPlayerRef.current.destroy();
        } catch {
          // ignore
        }
        wasmPlayerRef.current = null;
      }
      if (fpsTimer) {
        clearTimeout(fpsTimer);
        fpsTimer = null;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (skipTimer) {
        clearTimeout(skipTimer);
        skipTimer = null;
      }
      if (stallInterval) {
        clearInterval(stallInterval);
        stallInterval = null;
      }
      if (hls) {
        hls.destroy();
        hls = null;
      }
      if (mpegtsPlayer) {
        try {
          mpegtsPlayer.unload();
          mpegtsPlayer.detachMediaElement();
          mpegtsPlayer.destroy();
        } catch {
          // ignore
        }
        mpegtsPlayer = null;
      }
    };

    const startMpegTs = async (
      streamUrl: string,
      rawTarget: string,
      canRetryWithCloudProxy: boolean,
      onFail: (decodeError?: boolean) => void
    ) => {
      let failed = false;
      let codecTriggered = false;
      let hasMediaInfo = false;
      const failOnce = (decodeError = false) => {
        const videoHasCodecErr =
          decodeError || Boolean(video.error && (video.error.code === 3 || video.error.code === 4));
        if (cancelled) return;
        if (failed) {
          // Even if LOADING_COMPLETE / reconnect already ran, an asynchronous MSE decode error takes precedence!
          if (videoHasCodecErr && !codecTriggered) {
            codecTriggered = true;
            if (retryTimer) {
              clearTimeout(retryTimer);
              retryTimer = null;
            }
            onFail(true);
          }
          return;
        }
        failed = true;
        if (videoHasCodecErr) codecTriggered = true;
        onFail(videoHasCodecErr);
      };
      try {
        const mod = await getMpegtsModule();
        const mpegts = mod.default;
        if (cancelled || !mpegts.isSupported()) {
          failOnce(false);
          return;
        }
        cleanupPlayers();
        const absoluteStreamUrl =
          typeof window !== "undefined"
            ? new URL(streamUrl, window.location.href).toString()
            : streamUrl;
        const useWorker = !isSafariBrowser();
        const player = mpegts.createPlayer(
          { type: "mpegts", isLive: true, url: absoluteStreamUrl },
          createMpegtsConfig(useWorker)
        ) as unknown as MpegtsPlayerLike;
        mpegtsPlayer = player;
        // Immediate fail-fast if Chromium SourceBuffer rejects mid-GOP / MP2 / AC3 frame
        video.onerror = () => {
          failOnce(true);
        };
        player.attachMediaElement(video);
        player.on(mpegts.Events.MEDIA_INFO, (info: unknown) => {
          hasMediaInfo = true;
          if (cancelled || !info || typeof info !== "object") return;
          const mi = info as { width?: number; height?: number; fps?: number };
          const res = mi.height ? (mi.height >= 2000 ? `4K ${mi.height}p` : `${mi.height}p`) : "Live";
          const fpsTag = mi.fps && mi.fps >= 20 ? `${Math.round(mi.fps)}fps` : "";
          setStatusForUrl({
            key: url,
            error: null,
            notice: null,
            streamBadge: fpsTag ? `${res} · ${fpsTag} · TS` : `${res} · TS`,
          });
          scheduleFpsProbe();
        });
        player.on(mpegts.Events.LOADING_COMPLETE, () => {
          // Live HTTP .ts streams should never end (e.g. cloud proxy 300s limit); reconnect fast instead of waiting 9s!
          failOnce();
        });
        player.on(mpegts.Events.ERROR, (errType: unknown, errDetail: unknown, errInfo: unknown) => {
          const infoObj = (errInfo && typeof errInfo === "object" ? errInfo : {}) as {
            code?: number;
            msg?: string;
          };
          const code = typeof infoObj.code === "number" ? infoObj.code : 0;
          const detailStr = [
            typeof errDetail === "string" ? errDetail : "",
            typeof infoObj.msg === "string" ? infoObj.msg : "",
          ]
            .filter(Boolean)
            .join(" ");
          if (code >= 400) {
            lastHttpErrorCode = code;
          } else if (detailStr) {
            const m = detailStr.match(
              /\b(401|403|404|405|407|458|459|502|503|504|511|512|513|551)\b/
            );
            if (m) lastHttpErrorCode = Number(m[1]);
          } else if (typeof errType === "string" && /NetworkError/i.test(errType)) {
            lastHttpErrorCode = lastHttpErrorCode || 0;
          }
          if (
            canRetryWithCloudProxy &&
            lastHttpErrorCode === 0 &&
            typeof errType === "string" &&
            /NetworkError/i.test(errType)
          ) {
            failed = true;
            void startMpegTs(
              buildCloudStreamUrl(rawTarget, userAgent, referer),
              rawTarget,
              false,
              onFail
            );
            return;
          }
          const isCodecErr =
            (typeof errType === "string" && /MediaError|MSE|Codec/i.test(errType)) ||
            Boolean(
              detailStr &&
                /Codec|SourceBuffer|Demux|MediaError|Audio|Video|PIPELINE|Append/i.test(detailStr)
            );
          failOnce(isCodecErr);
        });
        player.load();
        tryAutoPlay(player.play());

        // Fast Open-GOP & stall watchdog: if MEDIA_INFO arrived yet Chromium MSE sits frozen at readyState=0
        // for 4.5s, hand over immediately to the universal WASM decoder; if playing freezes for 9s, reconnect.
        let lastTime = video.currentTime;
        let stuckTicks = 0;
        let bootTicks = 0;
        stallInterval = setInterval(() => {
          if (cancelled) return;
          if (video.error) {
            failOnce(video.error.code === 3 || video.error.code === 4);
            return;
          }
          if (video.readyState === 0 && video.videoWidth === 0) {
            bootTicks += 1;
            if ((hasMediaInfo && bootTicks >= 3) || bootTicks >= 7) {
              const codecStall = hasMediaInfo;
              bootTicks = 0;
              failOnce(codecStall);
            }
            return;
          }
          bootTicks = 0;
          if (video.paused || video.ended) {
            stuckTicks = 0;
            lastTime = video.currentTime;
            return;
          }
          if (Math.abs(video.currentTime - lastTime) < 0.05) {
            stuckTicks += 1;
            if (stuckTicks >= 6) {
              stuckTicks = 0;
              failOnce();
            }
          } else {
            stuckTicks = 0;
            lastTime = video.currentTime;
          }
        }, 1500);
      } catch {
        failOnce();
      }
    };

    const tryCandidate = (startIdx: number, attempt = 0) => {
      if (cancelled) return;
      let idx = startIdx;
      while (idx < candidates.length && lockedTargets.has(candidates[idx])) {
        idx += 1;
      }
      if (idx >= candidates.length) {
        const isHttpTarget = url.toLowerCase().startsWith("http://");
        const isWebBrowser = typeof window !== "undefined" && !window.smartKsDesktop;
        let errorMsg: string;
        if (lastHttpErrorCode === 511 || lastHttpErrorCode === 512 || lastHttpErrorCode === 513) {
          errorMsg = isWebBrowser && isHttpTarget
            ? `Provider blocked stream (HTTP ${lastHttpErrorCode}: CDN proxy shield, invalid/expired credentials, or cloud IP block). Open Smart KS Desktop / Android app from your Home IP and verify credentials.`
            : `Provider rejected stream (HTTP ${lastHttpErrorCode}: invalid/expired credentials, unsupported stream URL format, or panel IP/connection lock). Verify credentials or close other active devices.`;
        } else if (lastHttpErrorCode === 458 || lastHttpErrorCode === 459) {
          errorMsg = isWebBrowser && isHttpTarget
            ? `Provider rejected stream (HTTP ${lastHttpErrorCode}: max active connections or ISP/IP lock). Close other devices or open Smart KS Desktop / Android app.`
            : `Provider rejected stream (HTTP ${lastHttpErrorCode}: max connections active or ISP/IP lock). Close other devices and retry.`;
        } else if (
          lastHttpErrorCode === 401 ||
          lastHttpErrorCode === 403 ||
          lastHttpErrorCode === 404 ||
          lastHttpErrorCode === 405 ||
          lastHttpErrorCode === 407 ||
          lastHttpErrorCode === 410 ||
          lastHttpErrorCode === 551
        ) {
          errorMsg = `Stream unavailable (HTTP ${lastHttpErrorCode}).`;
        } else {
          errorMsg =
            isHttpTarget && isWebBrowser
              ? "Stream offline or blocked by provider (HTTP proxy). Try Smart KS Desktop / Android app or check active connections."
              : candidates.length > 1
                ? `All ${candidates.length} stream mirrors are currently offline (or max connections active).`
                : "Channel stream is currently offline (or max connections active).";
        }
        setStatusForUrl({
          key: url,
          notice: null,
          streamBadge: null,
          error: errorMsg,
        });
        if (autoSkipBroken && onNextChannel) {
          skipTimer = setTimeout(() => {
            if (!cancelled) onNextChannel();
          }, 1200);
        }
        return;
      }

      if (attempt === 0) {
        lastHttpErrorCode = 0;
      }
      const rawTarget = candidates[idx];
      if (idx > 0 && attempt === 0) {
        setStatusForUrl((prev) => ({
          ...prev,
          key: url,
          error: null,
          notice: `Switched to backup stream #${idx + 1}`,
        }));
      }

      // Up to 6 patient grace retries on transient HTTP 458 (max_connections=1 slot releasing during zap);
      // on MSE decode errors (e.g. mid-GOP non-IDR TS join), retry once after 350ms to catch next keyframe
      // before falling back immediately to .m3u8 / backup mirror.
      const handleStreamDrop = (decodeError = false) => {
        if (cancelled) return;
        const hasBackup = idx + 1 < candidates.length;
        const isTransientZapLock = lastHttpErrorCode === 458 && attempt < 6;
        const isHardReject =
          !isTransientZapLock &&
          ([401, 403, 404, 405, 407, 410, 458, 459, 511, 512, 513, 551].includes(lastHttpErrorCode) ||
            (hasBackup && (lastHttpErrorCode === 502 || lastHttpErrorCode === 504)));
        if (!isTransientZapLock && [401, 403, 404, 405, 407, 410, 511, 512, 513].includes(lastHttpErrorCode)) {
          lockedTargets.add(rawTarget);
        }
        const maxRetries = isTransientZapLock ? 6 : decodeError ? 1 : isHardReject ? 0 : 2;
        if (attempt < maxRetries) {
          const nextAttempt = attempt + 1;
          setStatusForUrl((prev) => ({
            ...prev,
            key: url,
            error: null,
            notice:
              lastHttpErrorCode === 458
                ? "Waiting for previous channel slot to close..."
                : decodeError
                  ? "Syncing video keyframe..."
                  : `Reconnecting stream (${nextAttempt}/${maxRetries})...`,
          }));
          const waitMs =
            lastHttpErrorCode === 458
              ? Math.min(2500, nextAttempt * 900)
              : decodeError
                ? 350
                : nextAttempt * 900;
          retryTimer = setTimeout(() => tryCandidate(idx, nextAttempt), waitMs);
        } else {
          retryTimer = setTimeout(() => tryCandidate(idx + 1, 0), isHardReject ? 350 : 200);
        }
      };

      const startWasmPlayback = (
        streamUrl: string,
        wasmMode: "live-ts" | "hls-ts" | "vod",
        ext: string | undefined,
        wasmRawTarget: string,
        delayMs = 0
      ) => {
        if (cancelled) return;
        cleanupPlayers();
        try {
          video.removeAttribute("src");
          video.load();
        } catch {}
        lastHttpErrorCode = 0;

        setStatusForUrl({
          key: url,
          error: null,
          notice: "Po hapet me dekoderin universal...",
          streamBadge: null,
        });
        setWasmState({
          key: url,
          active: true,
          paused: false,
          mode: wasmMode,
          currentSec: 0,
          durationSec: 0,
        });

        const launch = () => {
          if (cancelled) return;
          const canvas = canvasRef.current;
          if (!canvas) {
            setWasmState({ key: url, active: false, paused: false, mode: wasmMode, currentSec: 0, durationSec: 0 });
            handleStreamDrop(false);
            return;
          }
          const absoluteStreamUrl =
            typeof window !== "undefined"
              ? new URL(streamUrl, window.location.href).toString()
              : streamUrl;
          const wp = new FfmpegWasmPlayer({
            canvas,
            url: absoluteStreamUrl,
            mode: wasmMode,
            ext,
            muted: video.muted,
            volume: video.volume,
            onMetadata: (meta) => {
              if (cancelled) return;
              const res = meta.height >= 2000 ? `4K ${meta.height}p` : `${meta.height || 1080}p`;
              const rateTag = meta.interlaced ? "50Hz" : meta.fps >= 20 ? `${Math.round(meta.fps)}fps` : "";
              const badge = [res, rateTag, "WASM"].filter(Boolean).join(" · ");
              setStatusForUrl((prev) =>
                prev.key === url ? { ...prev, error: null, streamBadge: badge } : prev
              );
              if (meta.durationSec > 0) {
                setWasmState((prev) =>
                  prev.key === url ? { ...prev, durationSec: meta.durationSec } : prev
                );
              }
            },
            onPlaying: () => {
              if (cancelled) return;
              setStatusForUrl((prev) => (prev.key === url ? { ...prev, error: null, notice: null } : prev));
            },
            onTimeUpdate: (curSec, durSec) => {
              if (cancelled) return;
              setWasmState((prev) =>
                prev.key === url ? { ...prev, currentSec: curSec, durationSec: durSec || prev.durationSec } : prev
              );
            },
            onEnded: () => {
              if (cancelled) return;
              if (wasmMode === "vod") {
                setWasmState((prev) => (prev.key === url ? { ...prev, paused: true } : prev));
              } else {
                handleStreamDrop(false);
              }
            },
            onError: (msg) => {
              if (cancelled) return;
              const codeM = msg.match(/\b(401|403|404|405|407|410|458|459|511|512|513|551)\b/);
              if (codeM) lastHttpErrorCode = Number(codeM[1]);
              if (msg.includes("WASM")) WASM_PREFERRED_STREAMS.delete(wasmRawTarget);
              setWasmState({ key: url, active: false, paused: false, mode: wasmMode, currentSec: 0, durationSec: 0 });
              handleStreamDrop(false);
            },
          });
          wasmPlayerRef.current = wp;
        };

        if (delayMs > 0) {
          wasmDelayTimer = setTimeout(launch, delayMs);
        } else {
          wasmDelayTimer = setTimeout(launch, 20);
        }
      };

      const startStream = (streamUrl: string, canRetryWithCloudProxy: boolean) => {
        if (cancelled) return;
        cleanupPlayers();
        setWasmState({ key: url, active: false, paused: false, mode: "live-ts", currentSec: 0, durationSec: 0 });

        let lastMediaRecoverAt = 0;
        let mediaRecoverCount = 0;
        let videoErrRecoverCount = 0;
        let fragErrorStreak = 0;
        const lower = rawTarget.toLowerCase().split("?")[0];
        const isVodPath = /\/(movie|series)\//i.test(lower) && !lower.endsWith(".m3u8");
        const isDirectFile = /\.(mp4|mkv|webm|mov|m4v|avi|flv|wmv)$/.test(lower) || isVodPath;
        const vodExt = lower.match(/\.([a-z0-9]{2,5})$/)?.[1] || "mp4";

        const captureHlsHttpCode = (data: unknown) => {
          const respCode = (data as { response?: { code?: number } }).response?.code;
          if (typeof respCode === "number" && respCode >= 400) {
            lastHttpErrorCode = respCode;
          }
        };

        if (isDirectFile) {
          if (vodExt === "avi" || vodExt === "flv" || vodExt === "wmv") {
            startWasmPlayback(streamUrl, "vod", vodExt, rawTarget, 0);
            return;
          }
          video.onerror = () => {
            if (cancelled) return;
            const errCode = video.error?.code;
            if ((errCode === 3 || errCode === 4) && typeof Worker !== "undefined") {
              startWasmPlayback(streamUrl, "vod", vodExt, rawTarget, 300);
              return;
            }
            if (canRetryWithCloudProxy) {
              startStream(buildCloudStreamUrl(rawTarget, userAgent, referer), false);
              return;
            }
            handleStreamDrop(false);
          };
          if (vodExt === "mkv" && typeof Worker !== "undefined") {
            vodAudioCheckTimer = setTimeout(() => {
              if (cancelled || wasmPlayerRef.current) return;
              const v = video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number };
              if (
                video.currentTime > 1.2 &&
                !video.muted &&
                typeof v.webkitAudioDecodedByteCount === "number" &&
                v.webkitAudioDecodedByteCount === 0
              ) {
                startWasmPlayback(streamUrl, "vod", vodExt, rawTarget, 300);
              }
            }, 3200);
          }
          video.src = streamUrl;
          tryAutoPlay(video.play());
          return;
        }

        if (looksLikeRawMpegTs(rawTarget)) {
          if (!isSafariBrowser() && WASM_PREFERRED_STREAMS.has(rawTarget) && typeof Worker !== "undefined") {
            startWasmPlayback(streamUrl, "live-ts", undefined, rawTarget, 0);
            return;
          }
          void startMpegTs(streamUrl, rawTarget, canRetryWithCloudProxy, (isCodecErr) => {
            if (isCodecErr && !isSafariBrowser() && typeof Worker !== "undefined") {
              WASM_PREFERRED_STREAMS.add(rawTarget);
              startWasmPlayback(streamUrl, "live-ts", undefined, rawTarget, 380);
              return;
            }
            handleStreamDrop(false);
          });
          return;
        }

        if (Hls.isSupported()) {
          const instance = new Hls(createHlsConfig(qualityMode));
          hls = instance;
          instance.loadSource(streamUrl);
          instance.attachMedia(video);

          // Catch Chromium <video> decode errors (e.g. PIPELINE_ERROR_DECODE) instead of freezing silently!
          video.onerror = () => {
            if (cancelled) return;
            if (!isSafariBrowser() && typeof Worker !== "undefined") {
              startWasmPlayback(streamUrl, "hls-ts", undefined, rawTarget, 250);
              return;
            }
            const now = Date.now();
            if (videoErrRecoverCount < 2 && now - lastMediaRecoverAt > 2000) {
              lastMediaRecoverAt = now;
              videoErrRecoverCount += 1;
              mediaRecoverCount += 1;
              try {
                if (videoErrRecoverCount === 1) instance.swapAudioCodec();
                instance.recoverMediaError();
                return;
              } catch {
                // fall through to backup mirror / error UI
              }
            }
            handleStreamDrop(true);
          };

          // Universal startup & playback stall watchdog (covers dead manifests, chunk loops, & paused decode hangs)
          let lastHlsTime = video.currentTime;
          let hlsStuckTicks = 0;
          let bootStuckTicks = 0;
          if (stallInterval) clearInterval(stallInterval);
          stallInterval = setInterval(() => {
            if (cancelled) return;
            if (video.error) {
              handleStreamDrop(true);
              return;
            }
            if (video.readyState === 0 && video.videoWidth === 0) {
              bootStuckTicks += 1;
              if (bootStuckTicks >= 5) {
                bootStuckTicks = 0;
                handleStreamDrop();
              }
              return;
            }
            bootStuckTicks = 0;
            if (video.paused || video.ended || video.readyState >= 3) {
              hlsStuckTicks = 0;
              lastHlsTime = video.currentTime;
              return;
            }
            if (Math.abs(video.currentTime - lastHlsTime) < 0.05) {
              hlsStuckTicks += 1;
              if (hlsStuckTicks >= 4) {
                hlsStuckTicks = 0;
                handleStreamDrop();
              }
            } else {
              hlsStuckTicks = 0;
              lastHlsTime = video.currentTime;
            }
          }, 3000);

          instance.on(Hls.Events.FRAG_BUFFERED, () => {
            fragErrorStreak = 0;
          });

          instance.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
            const screenH =
              typeof window !== "undefined"
                ? Math.round((window.screen?.height || 1080) * Math.min(window.devicePixelRatio || 1, 2))
                : 2160;
            const optimal = pickOptimalLevel(data.levels, qualityMode, screenH);
            if (qualityMode === "max") {
              instance.autoLevelCapping = -1;
            } else if (optimal >= 0) {
              instance.autoLevelCapping = optimal;
            }
            if (optimal >= 0) {
              instance.startLevel = optimal;
              instance.nextLevel = optimal;
            }
            startHlsAtSafeBoundary(instance, data.levels, optimal);
            tryAutoPlay(video.play());
            scheduleFpsProbe();
          });

          instance.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
            const lvl = instance.levels[data.level];
            if (!lvl || cancelled) return;
            const res = lvl.height ? (lvl.height >= 2000 ? `4K ${lvl.height}p` : `${lvl.height}p`) : "Live";
            const fps = getLevelFps(lvl);
            const fpsTag = fps >= 20 ? `${Math.round(fps)}fps` : "";
            const mbps = lvl.bitrate ? `${(lvl.bitrate / 1_000_000).toFixed(1)} Mbps` : "";
            const parts = [res, fpsTag, mbps, "Stable"].filter(Boolean);
            setStatusForUrl({
              key: url,
              error: null,
              notice: null,
              streamBadge: parts.join(" · "),
            });
          });

          instance.on(Hls.Events.ERROR, (_event, data) => {
            captureHlsHttpCode(data);
            if (cancelled) return;

            const respCode = (data as { response?: { code?: number } }).response?.code || 0;
            if (!data.fatal && data.type === Hls.ErrorTypes.NETWORK_ERROR && respCode >= 400) {
              fragErrorStreak += 1;
              if (fragErrorStreak >= 2) {
                try {
                  instance.stopLoad();
                } catch {
                  // ignore
                }
                handleStreamDrop();
                return;
              }
            }

            if (!data.fatal) return;

            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              const now = Date.now();
              const isIncompatibleCodec =
                data.details === "manifestIncompatibleCodecsError" ||
                data.details === "bufferAddCodecError";
              if (isIncompatibleCodec && !isSafariBrowser() && typeof Worker !== "undefined") {
                startWasmPlayback(streamUrl, "hls-ts", undefined, rawTarget, 250);
                return;
              }
              if (mediaRecoverCount < 3 && now - lastMediaRecoverAt > 2500) {
                lastMediaRecoverAt = now;
                mediaRecoverCount += 1;
                if (mediaRecoverCount === 2) {
                  instance.swapAudioCodec();
                }
                instance.recoverMediaError();
                return;
              }
              if (!isSafariBrowser() && typeof Worker !== "undefined") {
                startWasmPlayback(streamUrl, "hls-ts", undefined, rawTarget, 250);
                return;
              }
            }

            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && canRetryWithCloudProxy) {
              startStream(buildCloudStreamUrl(rawTarget, userAgent, referer), false);
              return;
            }

            // Fail over cleanly to .ts / backup mirror when HLS fails (or Safari native HLS on .m3u8)
            if (isLikelyM3u8Url(rawTarget)) {
              if (
                isSafariBrowser() &&
                video.canPlayType("application/vnd.apple.mpegurl") &&
                video.src !== streamUrl
              ) {
                cleanupPlayers();
                video.src = streamUrl;
                tryAutoPlay(video.play());
                scheduleFpsProbe();
                return;
              }
              handleStreamDrop();
              return;
            }

            void startMpegTs(streamUrl, rawTarget, canRetryWithCloudProxy, handleStreamDrop);
          });
        } else {
          video.onerror = () => {
            if (!cancelled) handleStreamDrop();
          };
          video.src = streamUrl;
          tryAutoPlay(video.play());
        }
      };

      const resolved = buildProxiedUrl(rawTarget, userAgent, referer);
      startStream(resolved.url, resolved.via === "direct");
    };

    const startInitialStream = () => {
      hasMountedStreamRef.current = true;
      tryCandidate(0, 0);
    };

    if (hasMountedStreamRef.current) {
      // Allow previous channel's TCP socket/proxy stream 220ms to close before claiming max_connections=1 slot,
      // and skip opening intermediate channels during rapid Up/Down zapping!
      zapSettleTimer = setTimeout(startInitialStream, 220);
    } else {
      startInitialStream();
    }

    return () => {
      cancelled = true;
      if (zapSettleTimer) {
        clearTimeout(zapSettleTimer);
        zapSettleTimer = null;
      }
      window.smartKsDesktop?.setPlaybackActive?.(false);
      cleanupPlayers();
      video.removeAttribute("src");
      video.load();
    };
  }, [url, candidates, userAgent, referer, qualityMode, autoSkipBroken, onNextChannel]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (document.activeElement?.tagName === "INPUT") return;
      const key = e.key.toLowerCase();
      if (key === "f") {
        if (!containerRef.current) return;
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          containerRef.current.requestFullscreen().catch(() => {});
        }
      } else if (key === "m") {
        const nextMuted = !(wasmPlayerRef.current ? muted : (videoRef.current?.muted ?? muted));
        if (videoRef.current) videoRef.current.muted = nextMuted;
        wasmPlayerRef.current?.setMuted(nextMuted);
        setMuted(nextMuted);
      } else if (key === " " && wasmPlayerRef.current) {
        e.preventDefault();
        const wp = wasmPlayerRef.current;
        setWasmState((prev) => {
          const nextPaused = !prev.paused;
          if (nextPaused) wp.pause();
          else wp.resume();
          return { ...prev, paused: nextPaused };
        });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [muted]);

  function toggleFullscreen() {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      containerRef.current.requestFullscreen().catch(() => {});
    }
  }

  function toggleMute() {
    const nextMuted = !muted;
    if (videoRef.current) {
      videoRef.current.muted = nextMuted;
    }
    wasmPlayerRef.current?.setMuted(nextMuted);
    setMuted(nextMuted);
  }

  function toggleWasmPlayPause() {
    const wp = wasmPlayerRef.current;
    if (!wp) return;
    setWasmState((prev) => {
      if (prev.key !== url) return prev;
      const nextPaused = !prev.paused;
      if (nextPaused) wp.pause();
      else wp.resume();
      return { ...prev, paused: nextPaused };
    });
  }

  function handleWasmVolume(val: number) {
    setVolume(val);
    if (videoRef.current) videoRef.current.volume = val;
    wasmPlayerRef.current?.setVolume(val);
    if (val > 0 && muted) {
      if (videoRef.current) videoRef.current.muted = false;
      wasmPlayerRef.current?.setMuted(false);
      setMuted(false);
    }
  }

  function formatSec(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    return h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
      : `${m}:${String(rem).padStart(2, "0")}`;
  }

  const videoObjectClass =
    aspectMode === "fill"
      ? "object-fill"
      : aspectMode === "zoom"
        ? "object-cover"
        : "object-contain";

  return (
    <div
      ref={containerRef}
      className="group relative flex h-full w-full flex-col justify-center overflow-hidden rounded-xl bg-black border border-white/[0.08]"
    >
      <video
        ref={videoRef}
        controls={!wasmActive}
        playsInline
        preload="auto"
        style={{ transform: "translateZ(0)" }}
        className={`${wasmActive ? "hidden" : "h-full w-full will-change-transform"} ${videoObjectClass}`}
      />
      <canvas
        ref={canvasRef}
        onDoubleClick={toggleFullscreen}
        onClick={() => {
          if (wasmActive) toggleWasmPlayPause();
        }}
        className={`${wasmActive ? "h-full w-full cursor-pointer" : "hidden"} ${videoObjectClass}`}
      />

      {wasmActive && (
        <div className="pointer-events-auto absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-4 py-3 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-200">
          {wasmState.mode === "vod" && wasmState.durationSec > 0 && (
            <input
              type="range"
              min={0}
              max={wasmState.durationSec}
              step={1}
              value={Math.min(wasmState.currentSec, wasmState.durationSec)}
              onChange={(e) => {
                const sec = Number(e.target.value);
                wasmPlayerRef.current?.seek(sec);
                setWasmState((prev) => ({ ...prev, currentSec: sec }));
              }}
              className="w-full accent-white h-1 cursor-pointer"
            />
          )}
          <div className="flex items-center justify-between gap-3 text-xs text-white">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={toggleWasmPlayPause}
                className="rounded-md p-1.5 hover:bg-white/15 transition"
                title={wasmState.paused ? "Play" : "Pause"}
              >
                {wasmState.paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={toggleMute}
                className="rounded-md p-1.5 hover:bg-white/15 transition"
                title="Mute (M)"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => handleWasmVolume(Number(e.target.value))}
                className="w-20 accent-white h-1 cursor-pointer"
              />
              {wasmState.mode === "vod" && wasmState.durationSec > 0 ? (
                <span className="font-mono text-[11px] text-zinc-300">
                  {formatSec(wasmState.currentSec)} / {formatSec(wasmState.durationSec)}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-emerald-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  LIVE
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={toggleFullscreen}
              className="rounded-md p-1.5 hover:bg-white/15 transition"
              title="Fullscreen (F)"
            >
              <Maximize2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent px-5 py-4 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-200">
        <div className="min-w-0">
          {group && (
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              {group}
            </div>
          )}
          <div className="flex items-center gap-2.5">
            <h2 className="truncate text-[15px] font-semibold text-white">{title}</h2>
            {streamBadge && (
              <span className="rounded-md border border-white/15 bg-black/70 px-2 py-0.5 font-mono text-[10px] text-zinc-300 shrink-0">
                {streamBadge}
              </span>
            )}
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 ml-4">
          <button
            type="button"
            onClick={toggleMute}
            className="rounded-lg bg-black/60 p-2 text-zinc-300 hover:bg-white/10 hover:text-white border border-white/10 transition"
            title="Mute (M)"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="rounded-lg bg-black/60 p-2 text-zinc-300 hover:bg-white/10 hover:text-white border border-white/10 transition"
            title="Fullscreen (F)"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {activeNotice && !activeError && (
        <div className="absolute left-4 bottom-16 rounded-lg border border-white/15 bg-black/85 px-3 py-1.5 text-[11px] font-mono text-zinc-300">
          {activeNotice}
        </div>
      )}

      {activeError && (
        <div className="absolute inset-x-4 bottom-16 mx-auto max-w-md rounded-xl border border-white/15 bg-[#0A0A0D] px-4 py-3 text-[12px] text-zinc-300 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 text-zinc-400 shrink-0 mt-0.5" />
            <span>{activeError}</span>
          </div>
          {onNextChannel && (
            <button
              type="button"
              onClick={onNextChannel}
              className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-medium text-black hover:bg-zinc-200 transition shrink-0"
            >
              Next
              <SkipForward className="h-3 w-3" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
