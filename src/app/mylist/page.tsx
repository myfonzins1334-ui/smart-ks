"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { PlaylistSourceType } from "@/lib/types";
import {
  CheckCircle2,
  AlertCircle,
  Lock,
  Upload,
  Trash2,
  Tv,
  Sparkles,
} from "lucide-react";

function MyListForm() {
  const searchParams = useSearchParams();
  const initialTarget =
    searchParams.get("mac") ||
    searchParams.get("code") ||
    searchParams.get("deviceId") ||
    "";

  const [target, setTarget] = useState(initialTarget);
  const [sourceType, setSourceType] = useState<PlaylistSourceType>("m3u_url");
  const [m3uUrl, setM3uUrl] = useState("");
  const [m3uText, setM3uText] = useState("");
  const [xtreamHost, setXtreamHost] = useState("");
  const [xtreamUser, setXtreamUser] = useState("");
  const [xtreamPass, setXtreamPass] = useState("");
  const [epgUrl, setEpgUrl] = useState("");
  const [saveOnline, setSaveOnline] = useState(true);
  const [detectEpg, setDetectEpg] = useState(true);
  const [pin, setPin] = useState("");

  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setM3uText(text);
    setSourceType("m3u_text");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    if (!target.trim()) {
      setStatus({ type: "error", text: "Please enter your TV MAC Address (e.g. 54:4b:53:xx:xx:xx)." });
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: target.trim(),
          name: "Main Playlist",
          sourceType,
          m3uUrl,
          m3uText,
          xtreamHost,
          xtreamUser,
          xtreamPass,
          epgUrl,
          saveOnline,
          detectEpg,
          pin: pin.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ type: "error", text: data.error || "Failed to send playlist." });
      } else {
        setStatus({
          type: "success",
          text: `Playlist uploaded to MAC ${data.macAddress}! Restart Smart KS or press 0 on your TV remote to reload.`,
        });
      }
    } catch {
      setStatus({ type: "error", text: "Network error while sending playlist." });
    } finally {
      setLoading(false);
    }
  }

  async function handleClear() {
    if (!target.trim()) {
      setStatus({ type: "error", text: "Enter your TV MAC Address to delete its playlist." });
      return;
    }
    setLoading(true);
    setStatus(null);
    try {
      const params = new URLSearchParams({ target: target.trim() });
      if (pin.trim()) params.set("pin", pin.trim());
      const res = await fetch(`/api/playlist?${params.toString()}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) {
        setStatus({ type: "error", text: data.error || "Could not delete playlist." });
      } else {
        setStatus({ type: "success", text: `Playlist deleted for MAC ${target.trim()}.` });
      }
    } catch {
      setStatus({ type: "error", text: "Network error while deleting playlist." });
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 sm:p-8 space-y-6 shadow-2xl"
    >
      {/* MAC Address */}
      <div>
        <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
          MAC Address
        </label>
        <div className="relative">
          <Tv className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-cyan-400" />
          <input
            type="text"
            value={target}
            onChange={(e) => setTarget(e.target.value.toLowerCase())}
            placeholder="e.g. 54:4b:53:1a:2b:3c"
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 pl-10 pr-4 py-3 text-sm font-mono text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <p className="mt-1.5 text-xs text-zinc-500">
          Open Smart KS on your TV (<code className="text-zinc-300">/tv</code>) to view your
          device&apos;s MAC Address.
        </p>
      </div>

      {/* Playlist Source Tabs */}
      <div>
        <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
          Playlist Source
        </label>
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-zinc-950 p-1 border border-zinc-800">
          {(
            [
              { id: "m3u_url", label: "M3U URL" },
              { id: "m3u_text", label: "Upload File" },
              { id: "xtream", label: "Xtream Codes" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSourceType(tab.id)}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                sourceType === tab.id
                  ? "bg-indigo-500 text-white"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Dynamic Source Inputs */}
      {sourceType === "m3u_url" && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Playlist URL (M3U / M3U8)
            </label>
            <button
              type="button"
              onClick={() =>
                setM3uUrl("https://iptv-org.github.io/iptv/languages/sqi.m3u")
              }
              className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300"
            >
              <Sparkles className="h-3 w-3" />
              Fill Public Albanian M3U
            </button>
          </div>
          <input
            type="url"
            value={m3uUrl}
            onChange={(e) => setM3uUrl(e.target.value)}
            placeholder="https://example.com/playlist.m3u8"
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      )}

      {sourceType === "xtream" && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
              Server Host URL
            </label>
            <input
              type="text"
              value={xtreamHost}
              onChange={(e) => setXtreamHost(e.target.value)}
              placeholder="http://portal.example.com:8080"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
              Username
            </label>
            <input
              type="text"
              value={xtreamUser}
              onChange={(e) => setXtreamUser(e.target.value)}
              placeholder="username"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
              Password
            </label>
            <input
              type="password"
              value={xtreamPass}
              onChange={(e) => setXtreamPass(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      )}

      {sourceType === "m3u_text" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Upload .m3u File or Paste Playlist
            </label>
            <label className="cursor-pointer rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700">
              Choose .m3u File
              <input
                type="file"
                accept=".m3u,.m3u8,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
          </div>
          <textarea
            rows={5}
            value={m3uText}
            onChange={(e) => setM3uText(e.target.value)}
            placeholder="#EXTM3U&#10;#EXTINF:-1,Channel Name&#10;https://..."
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3.5 font-mono text-xs text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
        </div>
      )}

      {/* EPG & PIN */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
            EPG URL (XMLTV, Optional)
          </label>
          <input
            type="url"
            value={epgUrl}
            onChange={(e) => setEpgUrl(e.target.value)}
            placeholder="https://example.com/epg.xml"
            className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
            Lock MAC with PIN (Optional)
          </label>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="4+ digit PIN"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* SIPTV-style checkboxes: Save Online & Detect EPG */}
      <div className="flex flex-wrap gap-6 rounded-xl border border-zinc-800 bg-zinc-950/60 px-4 py-3 text-xs text-zinc-300">
        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={saveOnline}
            onChange={(e) => setSaveOnline(e.target.checked)}
            className="h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-indigo-500"
          />
          <span>
            <strong>Save Online</strong> (Recommended for older Smart TVs)
          </span>
        </label>

        <label className="inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={detectEpg}
            onChange={(e) => setDetectEpg(e.target.checked)}
            className="h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-indigo-500"
          />
          <span>
            <strong>Detect EPG</strong>
          </span>
        </label>
      </div>

      {status && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-4 text-sm ${
            status.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-300"
          }`}
        >
          {status.type === "success" ? (
            <CheckCircle2 className="h-5 w-5 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          )}
          <span>{status.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={handleClear}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-3 text-xs font-semibold text-zinc-300 transition hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-50"
        >
          <Trash2 className="h-4 w-4" />
          Delete Playlist
        </button>

        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400 disabled:opacity-50"
        >
          <Upload className="h-4 w-4" />
          {loading ? "Sending..." : "Send"}
        </button>
      </div>
    </form>
  );
}

export default function MyListPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-12 sm:px-6">
        <div className="mb-8">
          <h1 className="text-3xl font-extrabold text-white">My List — Manage Playlist by MAC</h1>
          <p className="mt-2 text-sm text-zinc-400">
            100% Free • Enter your TV&apos;s MAC Address to upload or delete your M3U / Xtream
            playlist.
          </p>
        </div>

        <Suspense
          fallback={
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-8 text-sm text-zinc-400">
              Loading MAC playlist portal...
            </div>
          }
        >
          <MyListForm />
        </Suspense>
      </main>
    </div>
  );
}
