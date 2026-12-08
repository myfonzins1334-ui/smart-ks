"use client";

import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { AlertCircle, Maximize2, Volume2, VolumeX } from "lucide-react";

interface VideoPlayerProps {
  url: string;
  title: string;
  group?: string;
}

export function VideoPlayer({ url, title, group }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  const activeError = errorUrl === url ? errorMsg : null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !url) return;

    let hls: Hls | null = null;
    const isHls =
      url.toLowerCase().includes(".m3u8") ||
      !url.toLowerCase().match(/\.(mp4|mkv|webm)$/);

    if (isHls && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 30,
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) {
          setErrorUrl(url);
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setErrorMsg(
              "Stream unavailable or blocked by browser CORS/HTTP policy. Use HTTPS streams or the Smart KS desktop app."
            );
          } else {
            setErrorMsg("Unable to play this stream format.");
          }
        }
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl") || !isHls) {
      video.src = url;
      video.play().catch(() => {});
    }

    return () => {
      if (hls) hls.destroy();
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
      className="group relative flex h-full w-full flex-col justify-center overflow-hidden rounded-xl bg-black border border-white/[0.08]"
    >
      <video
        ref={videoRef}
        controls
        playsInline
        className="h-full w-full object-contain"
        onError={() => {
          setErrorUrl(url);
          setErrorMsg("Stream offline or unsupported codec in this browser.");
        }}
      />

      {/* Minimal Top Overlay */}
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
            title="Mute"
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
        <div className="absolute inset-x-4 bottom-16 mx-auto max-w-md rounded-xl border border-white/15 bg-[#0A0A0D]/95 px-4 py-3 text-[12px] text-zinc-300 flex items-start gap-2.5 backdrop-blur-md">
          <AlertCircle className="h-4 w-4 text-zinc-400 shrink-0 mt-0.5" />
          <span>{activeError}</span>
        </div>
      )}
    </div>
  );
}
