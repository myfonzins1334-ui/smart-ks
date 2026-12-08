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
    let recoveredMedia = false;

    const lower = url.toLowerCase();
    const isDirectFile = /\.(mp4|mkv|webm|mov|m4v)(\?|$)/i.test(lower);
    const useHls = !isDirectFile && Hls.isSupported();

    if (useHls) {
      // Low-RAM Smart TV tuned HLS.js configuration
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        maxBufferLength: 15,
        maxMaxBufferLength: 30,
        maxBufferSize: 20 * 1000 * 1000,
        backBufferLength: 10,
        fragLoadingMaxRetry: 4,
        manifestLoadingMaxRetry: 3,
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia && hls) {
          recoveredMedia = true;
          hls.recoverMediaError();
          return;
        }
        // Fallback to native <video> for raw MPEG-TS or direct MP4/MKV streams
        if (hls) {
          hls.destroy();
          hls = null;
        }
        video.src = url;
        video.play().catch(() => {
          setErrorUrl(url);
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            setErrorMsg(
              "Stream unavailable or blocked by browser HTTP/CORS rules. Use the Smart KS Android/Desktop app for HTTP & MPEG-TS streams."
            );
          } else {
            setErrorMsg("Unable to decode this stream in browser. Try the native Smart KS app.");
          }
        });
      });
    } else {
      video.src = url;
      video.play().catch(() => {});
    }

    return () => {
      if (hls) hls.destroy();
      video.removeAttribute("src");
      video.load();
    };
  }, [url]);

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
          setErrorMsg(
            "Stream offline, CORS-restricted, or requires native Android/Desktop app (MPEG-TS / HTTP)."
          );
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
