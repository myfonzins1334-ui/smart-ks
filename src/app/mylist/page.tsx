"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { normalizeInputHttpUrl } from "@/lib/m3u";
import { PlaylistSourceType } from "@/lib/types";
import { Check, AlertCircle, Lock, Trash2, Upload, Search } from "lucide-react";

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
  const [checking, setChecking] = useState(false);
  const [deviceInfo, setDeviceInfo] = useState<string | null>(null);
  const [status, setStatus] = useState<{ type: "success" | "error"; text: string } | null>(null);

  async function compressTextForUpload(raw: string): Promise<string> {
    if (typeof CompressionStream === "undefined") return raw;
    try {
      const encoded = new TextEncoder().encode(raw);
      const stream = new Response(encoded).body?.pipeThrough(new CompressionStream("gzip"));
      if (!stream) return raw;
      const buf = new Uint8Array(await new Response(stream).arrayBuffer());
      let bin = "";
      const chunk = 0x8000;
      for (let i = 0; i < buf.length; i += chunk) {
        bin += String.fromCharCode(...buf.subarray(i, i + chunk));
      }
      return `gz:${btoa(bin)}`;
    } catch {
      return raw;
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    let text = await file.text();
    if (text.length > 750_000) {
      text = text
        .split(/\r?\n/)
        .map((l) => l.trim().replace(/\s+tvg-id=""/gi, ""))
        .filter((l) => l && !l.startsWith("#EXTVLCOPT:"))
        .join("\n");
    }
    if (text.length > 750_000) {
      const gz = await compressTextForUpload(text);
      if (gz.length < text.length) {
        text = gz;
      }
    }
    setM3uText(text);
    setSourceType("m3u_text");
  }

  async function handleCheckMac() {
    if (!target.trim()) return;
    setChecking(true);
    setDeviceInfo(null);
    try {
      const res = await fetch(`/api/pair?mac=${encodeURIComponent(target.trim())}`);
      if (!res.ok) {
        setDeviceInfo("MAC valid format — ready for first playlist send.");
      } else {
        const data = await res.json();
        const count = data.playlists?.length ?? 0;
        setDeviceInfo(
          count > 0
            ? `Active · ${count} playlist saved (${data.macAddress})${data.hasPin ? " · PIN required" : ""}`
            : `Registered (${data.macAddress}) · No playlist uploaded yet${data.hasPin ? " · PIN required" : ""}`
        );
      }
    } catch {
      setDeviceInfo("Could not verify MAC status.");
    } finally {
      setChecking(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setStatus(null);
    const macHex = target.trim().replace(/[^a-fA-F0-9]/g, "");
    if (!target.trim() || macHex.length !== 12) {
      setStatus({
        type: "error",
        text: "Enter a valid 12-character MAC Address (e.g. 54:4b:53:00:52:bd).",
      });
      return;
    }

    if (sourceType === "m3u_text" && m3uText.length > 940_000) {
      setStatus({
        type: "error",
        text: "Compressed M3U file still exceeds 940 KB limit for MAC sync. Send the M3U URL or Xtream Codes instead (supports 25,000+ channels!).",
      });
      return;
    }

    if (pin.trim() && pin.trim().length < 4) {
      setStatus({
        type: "error",
        text: "PIN Lock must be at least 4 characters (or leave empty).",
      });
      return;
    }

    const preparedM3uUrl = normalizeInputHttpUrl(m3uUrl);
    const preparedHost = normalizeInputHttpUrl(xtreamHost).replace(/\/+$/, "");
    const preparedEpg = normalizeInputHttpUrl(epgUrl);

    setLoading(true);
    try {
      const res = await fetch("/api/playlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: target.trim(),
          name: "Main Playlist",
          sourceType,
          m3uUrl: preparedM3uUrl,
          m3uText,
          xtreamHost: preparedHost,
          xtreamUser: xtreamUser.trim(),
          xtreamPass: xtreamPass.trim(),
          epgUrl: preparedEpg,
          saveOnline,
          detectEpg,
          pin: pin.trim() || undefined,
        }),
      });
      const rawText = await res.text();
      let data: { error?: string; macAddress?: string; pairingCode?: string; playlistsCount?: number } = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        setStatus({
          type: "error",
          text:
            data.error ||
            (res.status === 413
              ? "Playlist payload too large. Use M3U URL or Xtream Codes instead."
              : `Failed to send playlist (HTTP ${res.status}).`),
        });
      } else {
        setStatus({
          type: "success",
          text: `Playlist sent to ${data.macAddress}. The target device loads it automatically within ~5 seconds (or press 0 to reload).`,
        });
        setDeviceInfo(
          `Active · ${data.playlistsCount} playlist saved (${data.macAddress}${data.pairingCode ? ` · Code ${data.pairingCode}` : ""})`
        );
      }
    } catch {
      setStatus({ type: "error", text: "Network error while sending playlist." });
    } finally {
      setLoading(false);
    }
  }

  async function handleClear() {
    if (!target.trim()) {
      setStatus({ type: "error", text: "Enter your MAC Address to delete its playlist." });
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
        setStatus({ type: "success", text: `Playlist deleted for ${target.trim()}.` });
        setDeviceInfo(null);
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
      className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-6 sm:p-8 space-y-6"
    >
      {/* MAC Address */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-[12px] font-medium text-zinc-300">MAC Address</label>
          <button
            type="button"
            onClick={handleCheckMac}
            disabled={checking || !target.trim()}
            className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-white disabled:opacity-40 transition"
          >
            <Search className="h-3 w-3" />
            {checking ? "Checking..." : "Check status"}
          </button>
        </div>
        <input
          type="text"
          value={target}
          onChange={(e) => setTarget(e.target.value.toLowerCase())}
          placeholder="54:4b:53:00:52:bd"
          className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-4 py-3 font-mono text-[14px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none transition"
        />
        {deviceInfo && (
          <p className="mt-2 text-[12px] text-zinc-400 font-mono">{deviceInfo}</p>
        )}
      </div>

      {/* Source Tabs */}
      <div>
        <label className="block text-[12px] font-medium text-zinc-300 mb-2">Source</label>
        <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#050507] p-1">
          {(
            [
              { id: "m3u_url", label: "M3U / M3U Plus" },
              { id: "m3u_text", label: "Upload File" },
              { id: "xtream", label: "Xtream Codes" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSourceType(tab.id)}
              className={`rounded-lg py-2 text-[12px] font-medium transition ${
                sourceType === tab.id
                  ? "bg-white text-black"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Dynamic Input */}
      {sourceType === "m3u_url" && (
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-[12px] font-medium text-zinc-300">M3U / M3U Plus URL</label>
            <button
              type="button"
              onClick={() =>
                setM3uUrl("https://iptv-org.github.io/iptv/languages/sqi.m3u")
              }
              className="text-[11px] text-zinc-400 hover:text-white underline underline-offset-4 transition"
            >
              Insert public Albanian M3U
            </button>
          </div>
          <input
            type="text"
            inputMode="url"
            value={m3uUrl}
            onChange={(e) => setM3uUrl(e.target.value)}
            placeholder="http://predator.digital:8080/get.php?..."
            className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-4 py-3 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none transition"
          />
        </div>
      )}

      {sourceType === "xtream" && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-2">Host URL</label>
            <input
              type="text"
              value={xtreamHost}
              onChange={(e) => setXtreamHost(e.target.value)}
              placeholder="http://host:8080"
              className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3.5 py-2.5 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-2">Username</label>
            <input
              type="text"
              value={xtreamUser}
              onChange={(e) => setXtreamUser(e.target.value)}
              placeholder="username"
              className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3.5 py-2.5 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[12px] font-medium text-zinc-300 mb-2">Password</label>
            <input
              type="password"
              value={xtreamPass}
              onChange={(e) => setXtreamPass(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3.5 py-2.5 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
            />
          </div>
        </div>
      )}

      {sourceType === "m3u_text" && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <label className="text-[12px] font-medium text-zinc-300">M3U File or Text</label>
            <label className="cursor-pointer rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.08] transition">
              Choose file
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
            className="w-full rounded-xl border border-white/[0.1] bg-[#050507] p-3.5 font-mono text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
          />
        </div>
      )}

      {/* EPG & PIN */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-[12px] font-medium text-zinc-300 mb-2">
            EPG URL <span className="text-zinc-500 font-normal">(optional)</span>
          </label>
          <input
            type="text"
            inputMode="url"
            value={epgUrl}
            onChange={(e) => setEpgUrl(e.target.value)}
            placeholder="https://example.com/epg.xml"
            className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3.5 py-2.5 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[12px] font-medium text-zinc-300 mb-2">
            PIN Lock <span className="text-zinc-500 font-normal">(optional)</span>
          </label>
          <div className="relative">
            <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="password"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              placeholder="4+ digits"
              className="w-full rounded-xl border border-white/[0.1] bg-[#050507] pl-9 pr-3.5 py-2.5 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Options */}
      <div className="flex flex-wrap gap-6 border-t border-white/[0.07] pt-5 text-[12px] text-zinc-300">
        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={saveOnline}
            onChange={(e) => setSaveOnline(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-white"
          />
          <span>Save online</span>
        </label>
        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={detectEpg}
            onChange={(e) => setDetectEpg(e.target.checked)}
            className="h-3.5 w-3.5 rounded accent-white"
          />
          <span>Detect EPG</span>
        </label>
      </div>

      {status && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border p-3.5 text-[13px] ${
            status.type === "success"
              ? "border-emerald-500/25 bg-emerald-500/[0.07] text-emerald-300"
              : "border-rose-500/25 bg-rose-500/[0.07] text-rose-300"
          }`}
        >
          {status.type === "success" ? (
            <Check className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{status.text}</span>
          {status.type === "success" && (
            <Link
              href="/tv"
              className="ml-auto shrink-0 rounded-lg bg-emerald-400/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-400/25 transition"
            >
              Open Player
            </Link>
          )}
        </div>
      )}

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={handleClear}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2.5 text-[12px] font-medium text-zinc-400 transition hover:bg-white/[0.05] hover:text-rose-300 disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Delete playlist
        </button>

        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-[13px] font-medium text-black transition hover:bg-zinc-200 disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5" />
          {loading ? "Sending..." : "Send"}
        </button>
      </div>
    </form>
  );
}

export default function MyListPage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#050507]">
      <Navbar />
      <main className="mx-auto w-full max-w-xl flex-1 px-5 py-16 sm:px-6">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white sm:text-3xl">
            My List
          </h1>
          <p className="mt-2 text-[14px] text-zinc-400">
            Send or delete playlists remotely using your device&apos;s MAC address.
          </p>
        </div>

        <Suspense
          fallback={
            <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-8 text-[13px] text-zinc-500">
              Loading...
            </div>
          }
        >
          <MyListForm />
        </Suspense>
      </main>
    </div>
  );
}
