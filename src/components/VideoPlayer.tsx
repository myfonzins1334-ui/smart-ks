"use client";

import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertTriangle, Maximize2, Volume2, VolumeX } from "lucide-react";

interface VideoPlayerProps {
  url: string;
  title: string;
  group?: string;
}

export function VideoPlayer({ url, title, group }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;

    setError(null);
    let hls: Hls | null = null;

    const isHls = url.toLowerCase().includes(".m3u8") || !url.toLowerCase().match(/\.(mp4|mkv|webm)$/);

    if (isHls && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {
          // Autoplay may be blocked without user interaction
        });
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setError("Stream network/CORS error. Note: HTTP streams on HTTPS pages may be blocked by browser mixed-content rules; use the Android/TV app or HTTPS streams.");
          } else {
            setError("Playback error: stream format unsupported or offline.");
          }
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl") || !isHls) {
      video.src = url;
      video.play().catch(() => {});
    } else {
      setError("This browser cannot play this stream format directly.");
    }

    return () => {
      if (hls) {
        hls.destroy();
      }
    };
  }, [url]);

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
      className="relative flex h-full w-full flex-col justify-center overflow-hidden rounded-2xl bg-black border border-zinc-800 shadow-2xl"
    >
      <video
        ref={videoRef}
        controls
        playsInline
        className="h-full w-full object-contain"
        onError={() =>
          setError("Could not load stream directly in browser (offline, CORS, or unsupported codec).")
        }
      />

      {/* Top Overlay */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/80 via-black/30 to-transparent p-4">
        <div>
          {group && (
            <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
              {group}
            </span>
          )}
          <h2 className="text-base sm:text-lg font-bold text-white drop-shadow">{title}</h2>
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={toggleMute}
            className="rounded-lg bg-black/60 p-2 text-zinc-200 hover:bg-zinc-800 border border-white/10"
            title="Mute / Unmute"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="rounded-lg bg-black/60 p-2 text-zinc-200 hover:bg-zinc-800 border border-white/10"
            title="Fullscreen"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {error && (
        <div className="absolute inset-x-4 bottom-16 mx-auto max-w-lg rounded-xl border border-amber-500/40 bg-zinc-950/95 p-4 text-xs text-amber-200 flex items-start gap-2.5 shadow-xl">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
