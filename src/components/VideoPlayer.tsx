"use client";

import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Maximize2, Volume2, VolumeX } from "lucide-react";

interface VideoPlayerProps {
  url: string;
  title: string;
  group?: string;
  userAgent?: string;
  referer?: string;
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

function buildProxiedUrl(
  rawUrl: string,
  userAgent?: string,
  referer?: string
): { url: string; via: "desktop" | "cloud" | "direct" } {
  const desktop = typeof window !== "undefined" ? window.smartKsDesktop : undefined;
  const params = new URLSearchParams({ url: rawUrl });
  if (userAgent) params.set("ua", userAgent);
  if (referer) params.set("ref", referer);

  // Inside Smart KS MacBook / Windows Desktop App: always use the built-in zero-CORS local proxy!
  if (desktop?.proxyBaseUrl) {
    return {
      url: `${desktop.proxyBaseUrl}/stream?${params.toString()}`,
      via: "desktop",
    };
  }

  // In HTTPS web browser: proxy http:// streams automatically to avoid Mixed Content blocks
  const isHttpsPage =
    typeof window !== "undefined" && window.location.protocol === "https:";
  if (isHttpsPage && rawUrl.toLowerCase().startsWith("http://")) {
    return {
      url: `/api/stream?${params.toString()}`,
      via: "cloud",
    };
  }

  return { url: rawUrl, via: "direct" };
}

function looksLikeRawMpegTs(rawUrl: string): boolean {
  const lower = rawUrl.toLowerCase().split("?")[0];
  if (lower.endsWith(".ts")) return true;
  if (lower.endsWith(".m3u8") || /\.(mp4|mkv|webm|mov|m4v)$/.test(lower)) return false;
  // Common Xtream Codes live stream pattern: http://host:port/live/user/pass/12345 or /user/pass/12345
  if (/\/live\/[^/]+\/[^/]+\/\d+$/i.test(lower) || /\/[^/]+\/[^/]+\/\d+$/i.test(lower)) {
    return true;
  }
  return false;
}

export function VideoPlayer({ url, title, group, userAgent, referer }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  const activeError = errorUrl === url ? errorMsg : null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;

    let cancelled = false;
    let hls: Hls | null = null;
    let mpegtsPlayer: MpegtsPlayerLike | null = null;

    const cleanupPlayers = () => {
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
      try {
        const mod = await import("mpegts.js");
        const mpegts = mod.default;
        if (cancelled || !mpegts.isSupported()) {
          onFail();
          return;
        }
        cleanupPlayers();
        const player = mpegts.createPlayer(
          {
            type: "mpegts",
            isLive: true,
            url: streamUrl,
          },
          {
            enableWorker: true,
            enableStashBuffer: false,
            liveBufferLatencyChasing: true,
            autoCleanupSourceBuffer: true,
          }
        ) as unknown as MpegtsPlayerLike;
        mpegtsPlayer = player;
        player.attachMediaElement(video);
        player.on(mpegts.Events.ERROR, () => {
          if (!cancelled) onFail();
        });
        player.load();
        const p = player.play();
        if (p && typeof (p as Promise<void>).catch === "function") {
          (p as Promise<void>).catch(() => {});
        }
      } catch {
        onFail();
      }
    };

    const startHls = (streamUrl: string, canRetryWithCloudProxy: boolean) => {
      if (cancelled) return;
      cleanupPlayers();

      let recoveredMedia = false;
      const lower = url.toLowerCase().split("?")[0];
      const isDirectFile = /\.(mp4|mkv|webm|mov|m4v)$/.test(lower);

      if (isDirectFile) {
        video.src = streamUrl;
        video.play().catch(() => {});
        return;
      }

      if (looksLikeRawMpegTs(url)) {
        void startMpegTs(streamUrl, () => {
          // If mpegts fails, try HLS in case server actually returns m3u8
          if (cancelled || !Hls.isSupported()) {
            setErrorUrl(url);
            setErrorMsg("Unable to open this live stream (offline or unsupported codec).");
            return;
          }
          const fallbackHls = new Hls({
            enableWorker: true,
            lowLatencyMode: true,
            maxBufferLength: 15,
            maxMaxBufferLength: 30,
          });
          hls = fallbackHls;
          fallbackHls.loadSource(streamUrl);
          fallbackHls.attachMedia(video);
          fallbackHls.on(Hls.Events.MANIFEST_PARSED, () => {
            video.play().catch(() => {});
          });
          fallbackHls.on(Hls.Events.ERROR, (_e, d) => {
            if (d.fatal && !cancelled) {
              setErrorUrl(url);
              setErrorMsg("Stream offline or unsupported codec.");
            }
          });
        });
        return;
      }

      if (Hls.isSupported()) {
        const instance = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          maxBufferLength: 15,
          maxMaxBufferLength: 30,
          maxBufferSize: 20 * 1000 * 1000,
          backBufferLength: 10,
          fragLoadingMaxRetry: 3,
          manifestLoadingMaxRetry: 2,
        });
        hls = instance;
        instance.loadSource(streamUrl);
        instance.attachMedia(video);
        instance.on(Hls.Events.MANIFEST_PARSED, () => {
          video.play().catch(() => {});
        });
        instance.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal || cancelled) return;

          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
            recoveredMedia = true;
            instance.recoverMediaError();
            return;
          }

          // If direct HTTPS hit CORS block in browser, retry via /api/stream cloud proxy!
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && canRetryWithCloudProxy) {
            const params = new URLSearchParams({ url });
            if (userAgent) params.set("ua", userAgent);
            if (referer) params.set("ref", referer);
            startHls(`/api/stream?${params.toString()}`, false);
            return;
          }

          // If HLS manifest parsing failed, the stream may be raw MPEG-TS bytes -> switch to mpegts.js!
          void startMpegTs(streamUrl, () => {
            if (cancelled) return;
            cleanupPlayers();
            video.src = streamUrl;
            video.play().catch(() => {
              setErrorUrl(url);
              setErrorMsg("Stream offline or codec unsupported on this device.");
            });
          });
        });
      } else {
        video.src = streamUrl;
        video.play().catch(() => {});
      }
    };

    const resolved = buildProxiedUrl(url, userAgent, referer);
    startHls(resolved.url, resolved.via === "direct");

    return () => {
      cancelled = true;
      cleanupPlayers();
      video.removeAttribute("src");
      video.load();
    };
  }, [url, userAgent, referer]);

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

  return (
    <div
      ref={containerRef}
      className="group relative flex h-full w-full flex-col justify-center overflow-hidden rounded-xl bg-black border border-white/[0.08]"
    >
      <video
        ref={videoRef}
        controls
        playsInline
        className="h-full w-full object-contain"
        onError={() => {
          setErrorUrl(url);
          setErrorMsg("Stream offline or unsupported codec.");
        }}
      />

      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/75 to-transparent px-5 py-4 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity duration-200">
        <div className="min-w-0">
          {group && (
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              {group}
            </div>
          )}
          <h2 className="truncate text-[15px] font-semibold text-white">{title}</h2>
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

      {activeError && (
        <div className="absolute inset-x-4 bottom-16 mx-auto max-w-md rounded-xl border border-white/15 bg-[#0A0A0D] px-4 py-3 text-[12px] text-zinc-300 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 text-zinc-400 shrink-0 mt-0.5" />
          <span>{activeError}</span>
        </div>
      )}
    </div>
  );
}
