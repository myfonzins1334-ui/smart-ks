"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Maximize2, SkipForward, Volume2, VolumeX } from "lucide-react";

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
  if (format === "auto" || !rawUrl) return rawUrl;
  try {
    const u = new URL(rawUrl);
    const mLive = u.pathname.match(/^\/live\/([^/]+)\/([^/]+)\/(\d+)(?:\.(ts|m3u8))?$/i);
    if (mLive) {
      return format === "hls"
        ? `${u.origin}/live/${mLive[1]}/${mLive[2]}/${mLive[3]}.m3u8`
        : `${u.origin}/live/${mLive[1]}/${mLive[2]}/${mLive[3]}.ts`;
    }
    const mRoot = u.pathname.match(/^\/([^/]+)\/([^/]+)\/(\d+)(?:\.ts)?$/i);
    if (mRoot && !["live", "movie", "series"].includes(mRoot[1].toLowerCase())) {
      return format === "hls"
        ? `${u.origin}/live/${mRoot[1]}/${mRoot[2]}/${mRoot[3]}.m3u8`
        : `${u.origin}/${mRoot[1]}/${mRoot[2]}/${mRoot[3]}`;
    }
  } catch {
    // ignore
  }
  return rawUrl;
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
      url: `${window.location.origin}/api/stream?${params.toString()}`,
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

/**
 * Selects the optimal HLS variant index:
 * - "efficient": Max resolution supported by the screen at the LOWEST bitrate available for that resolution!
 * - "saver": Best variant <= 720p with lowest bitrate (ideal for slow Wi-Fi / low data).
 * - "max": Highest resolution & bitrate available.
 */
function pickOptimalLevel(
  levels: Array<{ height?: number; width?: number; bitrate?: number }>,
  mode: QualityMode,
  displayHeight: number
): number {
  if (!levels || levels.length <= 1) return -1;

  if (mode === "max") {
    let bestIdx = 0;
    for (let i = 1; i < levels.length; i++) {
      const a = levels[i];
      const b = levels[bestIdx];
      const hDiff = (a.height || 0) - (b.height || 0);
      if (hDiff > 0 || (hDiff === 0 && (a.bitrate || 0) > (b.bitrate || 0))) {
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  const maxAllowedHeight =
    mode === "saver" ? 720 : Math.max(720, Math.min(2160, displayHeight || 1080));

  // Find the highest resolution within the screen's physical limit
  let targetHeight = 0;
  for (const lvl of levels) {
    const h = lvl.height || 0;
    if (h > targetHeight && h <= maxAllowedHeight) {
      targetHeight = h;
    }
  }

  if (targetHeight === 0) return 0; // Fallback to lowest available

  // Among all streams at targetHeight, pick the MOST EFFICIENT (lowest bitrate) encoding!
  let bestIdx = -1;
  let lowestBitrate = Infinity;
  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i];
    if ((lvl.height || 0) === targetHeight) {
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
  qualityMode = "efficient",
  streamFormat = "auto",
  aspectMode = "fit",
  autoSkipBroken = false,
  onNextChannel,
}: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [statusForUrl, setStatusForUrl] = useState<{
    key: string;
    error: string | null;
    notice: string | null;
    streamBadge: string | null;
  }>({ key: "", error: null, notice: null, streamBadge: null });
  const [muted, setMuted] = useState(false);

  const candidates = useMemo(() => {
    const backups = backupUrls ?? [];
    if (streamFormat === "auto" && looksLikeRawMpegTs(url)) {
      // On Chromium/Electron/Smart TV, HLS (.m3u8) has per-segment retry & PTS hole recovery,
      // making Xtream live TV dramatically more stable than unbroken raw .ts TCP streams.
      const hlsMirror = backups.find((u) => u.toLowerCase().includes(".m3u8"));
      if (hlsMirror) {
        return Array.from(new Set([hlsMirror, url, ...backups].filter(Boolean)));
      }
    }
    const primary = rewriteXtreamFormat(url, streamFormat);
    const list = [primary, url, ...backups].filter(Boolean);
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
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let skipTimer: ReturnType<typeof setTimeout> | null = null;
    let stallInterval: ReturnType<typeof setInterval> | null = null;
    let lastHttpErrorCode = 0;

    const cleanupPlayers = () => {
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

    const startMpegTs = async (streamUrl: string, onFail: () => void) => {
      let failed = false;
      const failOnce = () => {
        if (failed || cancelled) return;
        failed = true;
        onFail();
      };
      try {
        const mod = await getMpegtsModule();
        const mpegts = mod.default;
        if (cancelled || !mpegts.isSupported()) {
          failOnce();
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
          {
            enableWorker: useWorker,
            enableStashBuffer: true, // Absorbs IPTV TCP packet bursts cleanly (zero stutter!)
            stashInitialSize: 384 * 1024,
            liveBufferLatencyChasing: false, // Never forcibly seeks/jumps mid-playback
            liveSync: true,
            liveSyncTargetLatency: 2.5, // Healthy cushion for 2-4s IPTV GOP keyframes
            liveSyncMaxLatency: 6.5,
            liveSyncPlaybackRate: 1.04, // Gentle 4% catch-up with zero audio distortion
            autoCleanupSourceBuffer: true,
            autoCleanupMaxBackwardDuration: 15,
            autoCleanupMinBackwardDuration: 8,
          }
        ) as unknown as MpegtsPlayerLike;
        mpegtsPlayer = player;
        player.attachMediaElement(video);
        player.on(mpegts.Events.MEDIA_INFO, (info: unknown) => {
          if (cancelled || !info || typeof info !== "object") return;
          const mi = info as { width?: number; height?: number; videoCodec?: string };
          const res = mi.height ? `${mi.height}p` : "Live";
          setStatusForUrl({
            key: url,
            error: null,
            notice: null,
            streamBadge: `${res} · TS · Stable`,
          });
        });
        player.on(mpegts.Events.ERROR, (errType: unknown, errDetail: unknown, errInfo: unknown) => {
          const infoObj = (errInfo && typeof errInfo === "object" ? errInfo : {}) as {
            code?: number;
            msg?: string;
          };
          const code = typeof infoObj.code === "number" ? infoObj.code : 0;
          if (code === 458 || code === 459 || code === 401 || code === 403 || code === 404) {
            lastHttpErrorCode = code;
          } else if (typeof errDetail === "string" && /458|459|403|401/.test(errDetail)) {
            const m = errDetail.match(/\b(458|459|403|401)\b/);
            if (m) lastHttpErrorCode = Number(m[1]);
          } else if (typeof errType === "string" && /NetworkError/i.test(errType)) {
            lastHttpErrorCode = lastHttpErrorCode || 0;
          }
          failOnce();
        });
        player.load();
        const p = player.play();
        if (p && typeof (p as Promise<void>).catch === "function") {
          (p as Promise<void>).catch(() => {});
        }

        // Stall watchdog: if raw .ts freezes for >9s, reconnect smoothly
        let lastTime = video.currentTime;
        let stuckTicks = 0;
        stallInterval = setInterval(() => {
          if (cancelled || video.paused || video.ended) {
            stuckTicks = 0;
            lastTime = video.currentTime;
            return;
          }
          if (Math.abs(video.currentTime - lastTime) < 0.05) {
            stuckTicks += 1;
            if (stuckTicks >= 3) {
              stuckTicks = 0;
              failOnce();
            }
          } else {
            stuckTicks = 0;
            lastTime = video.currentTime;
          }
        }, 3000);
      } catch {
        failOnce();
      }
    };

    const tryCandidate = (idx: number, attempt = 0) => {
      if (cancelled) return;
      if (idx >= candidates.length) {
        const isHttpTarget = url.toLowerCase().startsWith("http://");
        const isWebBrowser = typeof window !== "undefined" && !window.smartKsDesktop;
        let errorMsg: string;
        if (lastHttpErrorCode === 458 || lastHttpErrorCode === 459) {
          errorMsg = isWebBrowser && isHttpTarget
            ? `Provider rejected stream (HTTP ${lastHttpErrorCode}: cloud IP / max active connections or ISP lock). Close other devices or open Smart KS Desktop / Android app.`
            : `Provider rejected stream (HTTP ${lastHttpErrorCode}: max connections active or ISP/IP lock). Close other devices and retry.`;
        } else if (lastHttpErrorCode === 401 || lastHttpErrorCode === 403 || lastHttpErrorCode === 404) {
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

      const rawTarget = candidates[idx];
      if (idx > 0 && attempt === 0) {
        setStatusForUrl((prev) => ({
          ...prev,
          key: url,
          error: null,
          notice: `Switched to backup stream #${idx + 1}`,
        }));
      }

      // If provider returned an explicit auth/limit code (401/403/404/458/459), skip redundant slow retries and fail over fast!
      const handleStreamDrop = () => {
        if (cancelled) return;
        const isHardReject = [401, 403, 404, 458, 459].includes(lastHttpErrorCode);
        const maxRetries = isHardReject ? 0 : 2;
        if (attempt < maxRetries) {
          const nextAttempt = attempt + 1;
          setStatusForUrl((prev) => ({
            ...prev,
            key: url,
            error: null,
            notice: `Reconnecting stream (${nextAttempt}/${maxRetries})...`,
          }));
          retryTimer = setTimeout(() => tryCandidate(idx, nextAttempt), nextAttempt * 900);
        } else {
          retryTimer = setTimeout(() => tryCandidate(idx + 1, 0), isHardReject ? 350 : 200);
        }
      };

      const startStream = (streamUrl: string, canRetryWithCloudProxy: boolean) => {
        if (cancelled) return;
        cleanupPlayers();

        let lastMediaRecoverAt = 0;
        let mediaRecoverCount = 0;
        const lower = rawTarget.toLowerCase().split("?")[0];
        const isDirectFile = /\.(mp4|mkv|webm|mov|m4v)$/.test(lower);

        if (isDirectFile) {
          video.src = streamUrl;
          video.play().catch(() => {});
          return;
        }

        if (looksLikeRawMpegTs(rawTarget)) {
          void startMpegTs(streamUrl, () => {
            if (cancelled || !Hls.isSupported()) {
              handleStreamDrop();
              return;
            }
            const fallbackHls = new Hls({
              enableWorker: true,
              lowLatencyMode: false,
              startFragPrefetch: true,
              liveSyncDurationCount: 2.5,
              liveMaxLatencyDurationCount: 6,
              maxLiveSyncPlaybackRate: 1.05,
              maxBufferLength: 16,
              maxMaxBufferLength: 32,
              backBufferLength: 10,
              maxBufferHole: 0.8,
              manifestLoadingMaxRetry: 2,
              fragLoadingMaxRetry: 3,
            });
            hls = fallbackHls;
            fallbackHls.loadSource(streamUrl);
            fallbackHls.attachMedia(video);
            fallbackHls.on(Hls.Events.MANIFEST_PARSED, () => {
              video.play().catch(() => {});
            });
            fallbackHls.on(Hls.Events.ERROR, (_e, d) => {
              if (d.fatal && !cancelled) handleStreamDrop();
            });
          });
          return;
        }

        if (Hls.isSupported()) {
          const instance = new Hls({
            enableWorker: true,
            lowLatencyMode: false, // Standard IPTV HLS stability: prevents 404/underrun micro-stutters
            startFragPrefetch: true, // Fast channel start without sacrificing stability
            startLevel: 0, // Instant first frame, then locks onto max-res efficient bitrate
            capLevelToPlayerSize: qualityMode !== "max",
            abrEwmaDefaultEstimate: qualityMode === "saver" ? 1_200_000 : 2_400_000,
            abrBandWidthFactor: 0.78,
            abrBandWidthUpFactor: 0.65,
            maxBufferLength: 16,
            maxMaxBufferLength: 32,
            maxBufferSize: 32 * 1000 * 1000,
            backBufferLength: 10,
            liveSyncDurationCount: 2.5, // Broadcast-stable live cushion
            liveMaxLatencyDurationCount: 6,
            maxLiveSyncPlaybackRate: 1.05, // Silky 5% smooth catch-up (zero stutter)
            maxBufferHole: 0.8, // Steps cleanly over IPTV PTS timestamp gaps
            maxStarvationDelay: 4,
            maxLoadingDelay: 4,
            nudgeOffset: 0.2,
            nudgeMaxRetry: 12,
            fragLoadingTimeOut: 28000,
            manifestLoadingTimeOut: 15000,
            levelLoadingTimeOut: 15000,
            fragLoadingMaxRetry: 4,
            manifestLoadingMaxRetry: 2,
          });
          hls = instance;
          instance.loadSource(streamUrl);
          instance.attachMedia(video);

          instance.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
            const screenH =
              typeof window !== "undefined"
                ? Math.round((window.screen?.height || 1080) * Math.min(window.devicePixelRatio || 1, 2))
                : 1080;
            const optimal = pickOptimalLevel(data.levels, qualityMode, screenH);
            if (optimal >= 0) {
              // Cap max ABR level to the most bandwidth-efficient encoding at max display resolution!
              instance.autoLevelCapping = optimal;
              instance.nextLevel = optimal;
            }
            video.play().catch(() => {});
          });

          instance.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => {
            const lvl = instance.levels[data.level];
            if (!lvl || cancelled) return;
            const res = lvl.height ? `${lvl.height}p` : "Live";
            const mbps = lvl.bitrate ? `${(lvl.bitrate / 1_000_000).toFixed(1)} Mbps` : "";
            setStatusForUrl({
              key: url,
              error: null,
              notice: null,
              streamBadge: mbps ? `${res} · ${mbps} · Stable` : `${res} · Stable`,
            });
          });

          instance.on(Hls.Events.ERROR, (_event, data) => {
            const respCode = (data as { response?: { code?: number } }).response?.code;
            if (typeof respCode === "number" && respCode >= 400) {
              lastHttpErrorCode = respCode;
            }
            if (!data.fatal || cancelled) return;

            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              const now = Date.now();
              if (mediaRecoverCount < 4 && now - lastMediaRecoverAt > 3000) {
                lastMediaRecoverAt = now;
                mediaRecoverCount += 1;
                if (mediaRecoverCount === 2) {
                  instance.swapAudioCodec();
                }
                instance.recoverMediaError();
                return;
              }
            }

            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && canRetryWithCloudProxy) {
              const params = new URLSearchParams({ url: rawTarget });
              if (userAgent) params.set("ua", userAgent);
              if (referer) params.set("ref", referer);
              startStream(`${window.location.origin}/api/stream?${params.toString()}`, false);
              return;
            }

            // Never feed an .m3u8 manifest URL into mpegts.js; fail over directly to backup/TS!
            if (isLikelyM3u8Url(rawTarget)) {
              handleStreamDrop();
              return;
            }

            void startMpegTs(streamUrl, handleStreamDrop);
          });
        } else {
          video.src = streamUrl;
          video.play().catch(() => {});
        }
      };

      const resolved = buildProxiedUrl(rawTarget, userAgent, referer);
      startStream(resolved.url, resolved.via === "direct");
    };

    tryCandidate(0, 0);

    return () => {
      cancelled = true;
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
      } else if (key === "m" && videoRef.current) {
        videoRef.current.muted = !videoRef.current.muted;
        setMuted(videoRef.current.muted);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function toggleFullscreen() {
    if (!containerRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      containerRef.current.requestFullscreen().catch(() => {});
    }
  }

  function toggleMute() {
    if (!videoRef.current) return;
    videoRef.current.muted = !videoRef.current.muted;
    setMuted(videoRef.current.muted);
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
        controls
        playsInline
        preload="auto"
        className={`h-full w-full ${videoObjectClass}`}
      />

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
