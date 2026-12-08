"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Check,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Unlock,
  Upload,
} from "lucide-react";
import type { PlaylistSourceType } from "@/lib/types";

interface AdminPlaylistInfo {
  id: string;
  name: string;
  sourceType: PlaylistSourceType;
  m3uUrl?: string;
  xtreamHost?: string;
  xtreamUser?: string;
  xtreamPass?: string;
  hasInlineText?: boolean;
  inlineTextSize?: number;
  epgUrl?: string;
  updatedAt: string;
}

interface AdminDeviceRow {
  deviceId: string;
  macAddress: string;
  pairingCode: string;
  hasPin: boolean;
  createdAt: string;
  updatedAt: string;
  playlists: AdminPlaylistInfo[];
}

interface AdminStats {
  totalDevices: number;
  activePlaylists: number;
  pinProtected: number;
  persistentDb: boolean;
  region: string;
}

interface TestResult {
  ok: boolean;
  testedUrl?: string;
  httpStatus?: number;
  server?: string;
  region?: string;
  elapsedMs?: number;
  format?: string;
  groupsCount?: number;
  detectedEpgUrl?: string | null;
  stats?: { total: number; live: number; movies: number; series: number };
  sampleChannels?: Array<{ name: string; group: string; kind: string; url: string }>;
  error?: string;
}

export default function HiddenAdminPage() {
  const [checkingSession, setCheckingSession] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");

  // Login form state
  const [emailInput, setEmailInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  // Dashboard state
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [devices, setDevices] = useState<AdminDeviceRow[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Assign / Edit form state
  const [targetMac, setTargetMac] = useState("");
  const [sourceType, setSourceType] = useState<PlaylistSourceType>("m3u_url");
  const [m3uUrl, setM3uUrl] = useState("");
  const [xtreamHost, setXtreamHost] = useState("");
  const [xtreamUser, setXtreamUser] = useState("");
  const [xtreamPass, setXtreamPass] = useState("");
  const [m3uText, setM3uText] = useState("");
  const [epgUrl, setEpgUrl] = useState("");
  const [pinInput, setPinInput] = useState("");
  const [clearPinChecked, setClearPinChecked] = useState(false);
  const [savingDevice, setSavingDevice] = useState(false);

  // URL diagnostics state
  const [testingUrl, setTestingUrl] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const loadOverview = useCallback(async () => {
    setLoadingData(true);
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (!res.ok) return;
      const data = await res.json();
      setAdminEmail(data.adminEmail || "");
      setStats(data.stats || null);
      setDevices(Array.isArray(data.devices) ? data.devices : []);
    } catch {
      // ignore network error
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    fetch("/api/admin/session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.authenticated) {
          setAuthenticated(true);
          setAdminEmail(data.email || "");
          void loadOverview();
        }
      })
      .catch(() => {})
      .finally(() => {
        setCheckingSession(false);
      });
  }, [loadOverview]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoginBusy(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: emailInput.trim(), password: passwordInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoginError(data.error || "Sign in failed.");
        return;
      }
      setAuthenticated(true);
      setAdminEmail(data.email || emailInput.trim());
      setPasswordInput("");
      await loadOverview();
    } catch {
      setLoginError("Network error while signing in.");
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/admin/logout", { method: "POST" }).catch(() => {});
    setAuthenticated(false);
    setDevices([]);
    setStats(null);
    setToast(null);
  }

  async function handleAssignSubmit(e: React.FormEvent) {
    e.preventDefault();
    setToast(null);
    if (!targetMac.trim()) {
      setToast({ type: "err", text: "Enter target MAC address." });
      return;
    }
    setSavingDevice(true);
    try {
      const res = await fetch("/api/admin/devices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "assign_playlist",
          target: targetMac.trim(),
          sourceType,
          m3uUrl,
          xtreamHost,
          xtreamUser,
          xtreamPass,
          m3uText,
          epgUrl,
          pin: pinInput.trim() || undefined,
          clearPin: clearPinChecked,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ type: "err", text: data.error || `HTTP ${res.status}` });
        return;
      }
      setToast({
        type: "ok",
        text: `Playlist assigned to ${data.macAddress} (${data.pairingCode}). Device syncs in <=10s.`,
      });
      await loadOverview();
    } catch {
      setToast({ type: "err", text: "Failed to save playlist." });
    } finally {
      setSavingDevice(false);
    }
  }

  async function handleTestSource(override?: {
    sourceType: PlaylistSourceType;
    m3uUrl?: string;
    xtreamHost?: string;
    xtreamUser?: string;
    xtreamPass?: string;
  }) {
    setTestingUrl(true);
    setTestResult(null);
    const payload = override ?? {
      sourceType,
      m3uUrl,
      xtreamHost,
      xtreamUser,
      xtreamPass,
    };
    try {
      const res = await fetch("/api/admin/test-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      setTestResult(data);
    } catch {
      setTestResult({ ok: false, error: "Request failed." });
    } finally {
      setTestingUrl(false);
    }
  }

  async function handleDeviceAction(
    mac: string,
    action: "clear_pin" | "clear_playlists" | "delete"
  ) {
    setToast(null);
    try {
      const res =
        action === "delete"
          ? await fetch(`/api/admin/devices?mac=${encodeURIComponent(mac)}`, { method: "DELETE" })
          : await fetch("/api/admin/devices", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action, target: mac }),
            });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ type: "err", text: data.error || `Failed (${res.status})` });
        return;
      }
      setToast({
        type: "ok",
        text:
          action === "delete"
            ? `Deleted device ${mac}.`
            : action === "clear_pin"
              ? `PIN removed for ${mac}.`
              : `Cleared playlists for ${mac}.`,
      });
      await loadOverview();
    } catch {
      setToast({ type: "err", text: "Action failed." });
    }
  }

  function loadDeviceIntoEditor(dev: AdminDeviceRow) {
    setTargetMac(dev.macAddress);
    const first = dev.playlists[0];
    if (first) {
      setSourceType(first.sourceType);
      setM3uUrl(first.m3uUrl || "");
      setXtreamHost(first.xtreamHost || "");
      setXtreamUser(first.xtreamUser || "");
      setXtreamPass(first.xtreamPass || "");
      setEpgUrl(first.epgUrl || "");
    } else {
      setSourceType("m3u_url");
      setM3uUrl("");
      setXtreamHost("");
      setXtreamUser("");
      setXtreamPass("");
      setEpgUrl("");
    }
    setPinInput("");
    setClearPinChecked(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter((d) => {
      if (d.macAddress.toLowerCase().includes(q)) return true;
      if (d.pairingCode.toLowerCase().includes(q)) return true;
      return d.playlists.some(
        (p) =>
          (p.m3uUrl || "").toLowerCase().includes(q) ||
          (p.xtreamHost || "").toLowerCase().includes(q) ||
          (p.xtreamUser || "").toLowerCase().includes(q)
      );
    });
  }, [devices, search]);

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#050507] flex items-center justify-center p-6">
        <div className="h-5 w-5 rounded-full border-2 border-white/20 border-t-white animate-spin" />
      </div>
    );
  }

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-[#050507] text-zinc-100 flex items-center justify-center p-6">
        <div className="w-full max-w-sm rounded-2xl border border-white/[0.09] bg-[#0A0A0D] p-7 space-y-6 shadow-2xl">
          <div className="space-y-1.5">
            <div className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.1] bg-[#050507]">
              <Lock className="h-4 w-4 text-zinc-300" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight text-white pt-1">Sign in</h1>
            <p className="text-[12px] text-zinc-500">Enter administrator credentials to continue.</p>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">Email</label>
              <input
                type="email"
                required
                autoComplete="username"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="email@domain.com"
                className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3.5 py-2.5 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[12px] font-medium text-zinc-300 mb-1.5">Password</label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#050507] pl-3.5 pr-10 py-2.5 text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {loginError && (
              <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.08] px-3 py-2 text-[12px] text-rose-300">
                {loginError}
              </div>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full rounded-xl bg-white py-2.5 text-[13px] font-medium text-black hover:bg-zinc-200 transition disabled:opacity-50"
            >
              {loginBusy ? "Verifying..." : "Sign in"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050507] text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#050507]/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.12] bg-[#0A0A0D]">
              <Shield className="h-4 w-4 text-emerald-400" />
            </div>
            <div>
              <div className="text-[14px] font-semibold text-white">Smart KS Admin</div>
              <div className="text-[11px] font-mono text-zinc-400">{adminEmail}</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              disabled={loadingData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0A0A0D] px-3 py-1.5 text-[12px] text-zinc-300 hover:text-white transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`} />
              Refresh
            </button>
            <Link
              href="/tv"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0A0A0D] px-3 py-1.5 text-[12px] text-zinc-300 hover:text-white transition"
            >
              <Play className="h-3.5 w-3.5" />
              Player
            </Link>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-200 hover:bg-rose-500/20 transition"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-6 space-y-6">
        {/* KPI Overview */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
              Registered MACs
            </div>
            <div className="mt-2 text-2xl font-semibold text-white">
              {stats?.totalDevices ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
              Active Playlists
            </div>
            <div className="mt-2 text-2xl font-semibold text-white">
              {stats?.activePlaylists ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
              PIN Locked MACs
            </div>
            <div className="mt-2 text-2xl font-semibold text-white">
              {stats?.pinProtected ?? 0}
            </div>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-5">
            <div className="text-[11px] font-mono uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Database className="h-3 w-3 text-emerald-400" />
              Storage &amp; Region
            </div>
            <div className="mt-2 text-[14px] font-mono text-emerald-300">
              {stats?.persistentDb ? "Upstash Redis ON" : "Local Memory"} · {stats?.region || "--"}
            </div>
          </div>
        </section>

        {toast && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-[13px] ${
              toast.type === "ok"
                ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300"
                : "border-rose-500/25 bg-rose-500/[0.08] text-rose-300"
            }`}
          >
            <Check className="h-4 w-4 shrink-0" />
            <span>{toast.text}</span>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Assign / Edit Playlist */}
          <form
            onSubmit={handleAssignSubmit}
            className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-white">
                Assign / Update MAC Playlist
              </h2>
              <span className="text-[11px] font-mono text-zinc-500">Admin override (bypasses PIN)</span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">MAC Address or Code</label>
                <input
                  type="text"
                  value={targetMac}
                  onChange={(e) => setTargetMac(e.target.value)}
                  placeholder="54:4b:53:00:52:bd"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3.5 py-2 font-mono text-[13px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Source Type</label>
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.1] bg-[#050507] p-1">
                  {(
                    [
                      { id: "m3u_url", label: "URL" },
                      { id: "xtream", label: "Xtream" },
                      { id: "m3u_text", label: "Text" },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSourceType(t.id)}
                      className={`rounded-lg py-1 text-[11px] font-medium transition ${
                        sourceType === t.id
                          ? "bg-white text-black"
                          : "text-zinc-400 hover:text-white"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {sourceType === "m3u_url" && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">M3U / M3U Plus URL</label>
                <input
                  type="text"
                  value={m3uUrl}
                  onChange={(e) => setM3uUrl(e.target.value)}
                  placeholder="http://host:8080/get.php?..."
                  className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3.5 py-2 text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
              </div>
            )}

            {sourceType === "xtream" && (
              <div className="grid gap-2.5 sm:grid-cols-3">
                <input
                  type="text"
                  value={xtreamHost}
                  onChange={(e) => setXtreamHost(e.target.value)}
                  placeholder="http://host:8080"
                  className="rounded-xl border border-white/[0.1] bg-[#050507] px-3 py-2 text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
                <input
                  type="text"
                  value={xtreamUser}
                  onChange={(e) => setXtreamUser(e.target.value)}
                  placeholder="Username"
                  className="rounded-xl border border-white/[0.1] bg-[#050507] px-3 py-2 text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
                <input
                  type="text"
                  value={xtreamPass}
                  onChange={(e) => setXtreamPass(e.target.value)}
                  placeholder="Password"
                  className="rounded-xl border border-white/[0.1] bg-[#050507] px-3 py-2 text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
              </div>
            )}

            {sourceType === "m3u_text" && (
              <textarea
                rows={3}
                value={m3uText}
                onChange={(e) => setM3uText(e.target.value)}
                placeholder="#EXTM3U..."
                className="w-full rounded-xl border border-white/[0.1] bg-[#050507] p-3 font-mono text-[11px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
              />
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">EPG URL (optional)</label>
                <input
                  type="text"
                  value={epgUrl}
                  onChange={(e) => setEpgUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3 py-2 text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">Set PIN (4+ digits)</label>
                <input
                  type="text"
                  value={pinInput}
                  disabled={clearPinChecked}
                  onChange={(e) => setPinInput(e.target.value)}
                  placeholder="Leave empty to keep"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#050507] px-3 py-2 text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none disabled:opacity-40"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-[12px] text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearPinChecked}
                  onChange={(e) => setClearPinChecked(e.target.checked)}
                  className="h-3.5 w-3.5 accent-white"
                />
                Remove existing PIN lock
              </label>

              <div className="flex items-center gap-2">
                {sourceType !== "m3u_text" && (
                  <button
                    type="button"
                    disabled={testingUrl}
                    onClick={() => void handleTestSource()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.14] bg-white/[0.03] px-3.5 py-2 text-[12px] font-medium text-zinc-200 hover:bg-white/[0.08] transition disabled:opacity-50"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    {testingUrl ? "Testing..." : "Test URL"}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingDevice}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-[12px] font-medium text-black hover:bg-zinc-200 transition disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {savingDevice ? "Saving..." : "Send to MAC"}
                </button>
              </div>
            </div>
          </form>

          {/* Source Diagnostics */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-white">Live Source Diagnostics</h2>
              <span className="text-[11px] font-mono text-zinc-500">
                Server Region: {stats?.region || "--"}
              </span>
            </div>

            {!testResult ? (
              <p className="text-[12px] leading-relaxed text-zinc-400">
                Click <span className="text-zinc-200">Test URL</span> in the editor or on any saved
                device row below to inspect HTTP status, CDN proxy headers, latency, and channel
                counts.
              </p>
            ) : (
              <div className="space-y-3 text-[12px]">
                <div
                  className={`rounded-xl border px-3.5 py-2.5 font-mono ${
                    testResult.ok
                      ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-300"
                      : "border-rose-500/25 bg-rose-500/[0.08] text-rose-300"
                  }`}
                >
                  <div>
                    HTTP {testResult.httpStatus ?? "ERR"} · {testResult.elapsedMs ?? 0}ms ·{" "}
                    {testResult.server || "No Server Header"} · Region {testResult.region}
                  </div>
                  {testResult.error && <div className="mt-1">{testResult.error}</div>}
                </div>

                {testResult.stats && (
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-2">
                      <div className="text-[10px] text-zinc-500">TOTAL</div>
                      <div className="font-mono text-white">{testResult.stats.total}</div>
                    </div>
                    <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-2">
                      <div className="text-[10px] text-zinc-500">LIVE</div>
                      <div className="font-mono text-white">{testResult.stats.live}</div>
                    </div>
                    <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-2">
                      <div className="text-[10px] text-zinc-500">MOVIES</div>
                      <div className="font-mono text-white">{testResult.stats.movies}</div>
                    </div>
                    <div className="rounded-lg border border-white/[0.08] bg-[#050507] p-2">
                      <div className="text-[10px] text-zinc-500">SERIES</div>
                      <div className="font-mono text-white">{testResult.stats.series}</div>
                    </div>
                  </div>
                )}

                {testResult.sampleChannels && testResult.sampleChannels.length > 0 && (
                  <div className="rounded-xl border border-white/[0.08] bg-[#050507] p-3 space-y-1.5">
                    <div className="text-[10px] font-mono uppercase text-zinc-500">
                      Sample Channels ({testResult.groupsCount} groups · {testResult.format})
                    </div>
                    {testResult.sampleChannels.map((ch, idx) => (
                      <div key={idx} className="truncate font-mono text-[11px] text-zinc-300">
                        {ch.name} — <span className="text-zinc-500">{ch.url}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Registered Devices Table */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#0A0A0D] overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.08] p-5">
            <h2 className="text-[15px] font-semibold text-white">
              Devices &amp; MAC Registry ({filteredDevices.length})
            </h2>
            <div className="relative w-full sm:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search MAC, code, URL, host..."
                className="w-full rounded-xl border border-white/[0.1] bg-[#050507] pl-9 pr-3 py-2 text-[12px] text-white placeholder:text-zinc-600 focus:border-white/30 focus:outline-none"
              />
            </div>
          </div>

          <div className="divide-y divide-white/[0.06]">
            {filteredDevices.length === 0 ? (
              <div className="p-8 text-center text-[13px] text-zinc-500">
                No matching devices found.
              </div>
            ) : (
              filteredDevices.map((dev) => {
                const pl = dev.playlists[0];
                return (
                  <div
                    key={dev.macAddress}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-white/[0.02] transition"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[14px] font-semibold text-white">
                          {dev.macAddress}
                        </span>
                        <span className="rounded-md border border-white/[0.1] bg-[#050507] px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                          {dev.pairingCode}
                        </span>
                        {dev.hasPin && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-mono text-amber-300">
                            <KeyRound className="h-3 w-3" />
                            PIN
                          </span>
                        )}
                        <span className="text-[11px] text-zinc-500 font-mono">
                          Updated {new Date(dev.updatedAt).toLocaleString()}
                        </span>
                      </div>

                      {pl ? (
                        <div className="text-[12px] font-mono text-zinc-400 truncate">
                          <span className="text-emerald-400 mr-2">[{pl.sourceType}]</span>
                          {pl.sourceType === "m3u_url" && pl.m3uUrl}
                          {pl.sourceType === "xtream" &&
                            `${pl.xtreamHost} (user: ${pl.xtreamUser})`}
                          {pl.sourceType === "m3u_text" &&
                            `Inline M3U (${Math.round((pl.inlineTextSize || 0) / 1024)} KB)`}
                        </div>
                      ) : (
                        <div className="text-[12px] text-zinc-500">No playlist saved yet.</div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => loadDeviceIntoEditor(dev)}
                        className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.1] transition"
                      >
                        Edit / Assign
                      </button>

                      {pl && pl.sourceType !== "m3u_text" && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleTestSource({
                              sourceType: pl.sourceType,
                              m3uUrl: pl.m3uUrl,
                              xtreamHost: pl.xtreamHost,
                              xtreamUser: pl.xtreamUser,
                              xtreamPass: pl.xtreamPass,
                            })
                          }
                          className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.1] transition"
                        >
                          Test
                        </button>
                      )}

                      {dev.hasPin && (
                        <button
                          type="button"
                          onClick={() => void handleDeviceAction(dev.macAddress, "clear_pin")}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200 hover:bg-amber-500/20 transition"
                        >
                          <Unlock className="h-3 w-3" />
                          Reset PIN
                        </button>
                      )}

                      {pl && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleDeviceAction(dev.macAddress, "clear_playlists")
                          }
                          className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-300 hover:bg-white/[0.1] transition"
                        >
                          Clear List
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDeviceAction(dev.macAddress, "delete")}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200 hover:bg-rose-500/20 transition"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
