"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { VideoPlayer } from "@/components/VideoPlayer";
import { Logo } from "@/components/Logo";
import { Channel, ContentKind, PlaylistConfig } from "@/lib/types";
import {
  Star,
  Search,
  RefreshCw,
  ArrowLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Zap,
  ChevronLeft,
  ChevronRight,
  Settings,
  X,
  Download,
  Check,
} from "lucide-react";

const FAVORITES_KEY = "smartks_favorites";
const MAC_KEY = "smartks_mac_address";
const LITE_KEY = "smartks_lite_mode";
const AUTO_UPDATE_KEY = "smartks_auto_update";
const WEB_VERSION = "1.3.0";
const PAGE_SIZE = 60;

interface DesktopBridge {
  version: string;
  platform: string;
  proxyBaseUrl?: string;
  getAutoUpdate: () => Promise<boolean>;
  setAutoUpdate: (enabled: boolean) => Promise<boolean>;
  checkForUpdate: () => Promise<{
    hasUpdate: boolean;
    currentVersion: string;
    latestVersion: string;
    downloadUrl: string | null;
  }>;
  installUpdate: (downloadUrl: string) => Promise<boolean>;
}

declare global {
  interface Window {
    smartKsDesktop?: DesktopBridge;
  }
}

export default function TVPlayerPage() {
  const [macAddress, setMacAddress] = useState<string>("");
  const [playlists, setPlaylists] = useState<PlaylistConfig[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [playlistFormat, setPlaylistFormat] = useState<string>("m3u");
  const [activeKind, setActiveKind] = useState<"all" | ContentKind | "favorites">("all");
  const [selectedGroup, setSelectedGroup] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [liteMode, setLiteMode] = useState(false);
  const [autoUpdate, setAutoUpdate] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [appVersion, setAppVersion] = useState(WEB_VERSION);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [pendingUpdateUrl, setPendingUpdateUrl] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showMacOverlay, setShowMacOverlay] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [origin, setOrigin] = useState("https://smart-ks-b7us.vercel.app");
  const lastPlaylistStampRef = useRef<string>("");

  const loadPlaylist = useCallback(async (pl: PlaylistConfig) => {
    setLoadingChannels(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/m3u", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: pl.sourceType,
          m3uUrl: pl.m3uUrl,
          m3uText: pl.m3uText,
          xtreamHost: pl.xtreamHost,
          xtreamUser: pl.xtreamUser,
          xtreamPass: pl.xtreamPass,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data.error || "Failed to load playlist.");
      } else {
        setChannels(data.channels || []);
        setGroups(["All", ...(data.groups || [])]);
        setPlaylistFormat(data.format || "m3u");
        setPage(0);
        if (data.channels?.length > 0) {
          setSelectedChannel(data.channels[0]);
        }
      }
    } catch {
      setLoadError("Network error loading playlist.");
    } finally {
      setLoadingChannels(false);
    }
  }, []);

  const refreshFromServer = useCallback(
    async (mac: string, force = false) => {
      try {
        const res = await fetch(`/api/pair?mac=${encodeURIComponent(mac)}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        const incoming: PlaylistConfig[] = Array.isArray(data.playlists) ? data.playlists : [];
        if (incoming.length > 0) {
          const stamp = `${incoming[0].id}:${incoming[0].updatedAt}`;
          if (force || stamp !== lastPlaylistStampRef.current) {
            lastPlaylistStampRef.current = stamp;
            setPlaylists(incoming);
            setShowMacOverlay(false);
            void loadPlaylist(incoming[0]);
          }
        } else if (lastPlaylistStampRef.current !== "") {
          // Playlist was remotely deleted via /mylist
          lastPlaylistStampRef.current = "";
          setPlaylists([]);
          setChannels([]);
          setSelectedChannel(null);
        }
      } catch {
        // ignore
      }
    },
    [loadPlaylist]
  );

  useEffect(() => {
    const existingMac = localStorage.getItem(MAC_KEY) || undefined;
    fetch("/api/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mac: existingMac }),
    })
      .then((r) => r.json())
      .then((data) => {
        setOrigin(window.location.origin);
        try {
          const savedFavs = localStorage.getItem(FAVORITES_KEY);
          if (savedFavs) setFavorites(JSON.parse(savedFavs));
          const savedLite = localStorage.getItem(LITE_KEY);
          const lowMemDevice =
            typeof navigator !== "undefined" &&
            "deviceMemory" in navigator &&
            Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory) <= 2;
          setLiteMode(savedLite ? savedLite === "1" : lowMemDevice);

          const savedAuto = localStorage.getItem(AUTO_UPDATE_KEY);
          if (savedAuto !== null) {
            setAutoUpdate(savedAuto !== "0");
          }
          if (window.smartKsDesktop) {
            setAppVersion(window.smartKsDesktop.version);
            window.smartKsDesktop
              .getAutoUpdate()
              .then((enabled) => setAutoUpdate(enabled))
              .catch(() => {});
          }
        } catch {
          // ignore
        }
        if (data.macAddress) {
          localStorage.setItem(MAC_KEY, data.macAddress);
          setMacAddress(data.macAddress);
          const loadedPlaylists: PlaylistConfig[] = data.playlists || [];
          setPlaylists(loadedPlaylists);
          if (loadedPlaylists.length > 0) {
            lastPlaylistStampRef.current = `${loadedPlaylists[0].id}:${loadedPlaylists[0].updatedAt}`;
            void loadPlaylist(loadedPlaylists[0]);
          }
        }
      })
      .catch(() => {});
  }, [loadPlaylist]);

  // Continuously sync playlists pushed remotely from /mylist to this device's MAC address
  useEffect(() => {
    if (!macAddress) return;
    const intervalMs = playlists.length === 0 ? 4000 : 10000;
    const interval = setInterval(() => {
      void refreshFromServer(macAddress, false);
    }, intervalMs);
    return () => clearInterval(interval);
  }, [macAddress, playlists.length, refreshFromServer]);

  // Automatic Web/TV version check when Auto-Update is enabled
  useEffect(() => {
    if (!autoUpdate) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/version");
        if (!res.ok) return;
        const data = await res.json();
        if (data.version && data.version !== WEB_VERSION && !window.smartKsDesktop) {
          // Smoothly reload Web/Smart TV app to pick up new version when Auto-Update is ON
          window.location.reload();
        }
      } catch {
        // ignore
      }
    }, 30 * 60 * 1000);
    return () => clearInterval(timer);
  }, [autoUpdate]);

  const filteredChannels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return channels.filter((ch) => {
      if (activeKind === "favorites" && !favorites.includes(ch.url)) return false;
      if (activeKind !== "all" && activeKind !== "favorites" && ch.kind !== activeKind)
        return false;
      if (selectedGroup !== "All" && ch.group !== selectedGroup) return false;
      if (q && !ch.name.toLowerCase().includes(q) && !ch.group.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [channels, activeKind, selectedGroup, searchQuery, favorites]);

  const totalPages = Math.max(1, Math.ceil(filteredChannels.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleChannels = useMemo(() => {
    const start = safePage * PAGE_SIZE;
    return filteredChannels.slice(start, start + PAGE_SIZE);
  }, [filteredChannels, safePage]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (document.activeElement?.tagName === "INPUT") return;
      const kc = e.keyCode;

      if (showSettings) {
        if (e.key === "Escape" || kc === 10009 || kc === 461) {
          e.preventDefault();
          setShowSettings(false);
        }
        return;
      }

      if (e.key === "0" || kc === 48) {
        if (macAddress) {
          e.preventDefault();
          void refreshFromServer(macAddress, true);
        }
        return;
      }

      if (kc === 10009 || kc === 461 || e.key === "Escape") {
        if (channels.length > 0) {
          e.preventDefault();
          setSidebarOpen((v) => !v);
        }
        return;
      }

      if (e.key.toLowerCase() === "s" && channels.length > 0) {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }

      if (!filteredChannels.length) return;
      const idx = selectedChannel
        ? filteredChannels.findIndex((c) => c.id === selectedChannel.id)
        : 0;

      if (e.key === "ArrowDown" || kc === 428 || kc === 34 || kc === 167) {
        e.preventDefault();
        const nextIdx = (idx + 1) % filteredChannels.length;
        setSelectedChannel(filteredChannels[nextIdx]);
        setPage(Math.floor(nextIdx / PAGE_SIZE));
      } else if (e.key === "ArrowUp" || kc === 427 || kc === 33 || kc === 166) {
        e.preventDefault();
        const prevIdx = (idx - 1 + filteredChannels.length) % filteredChannels.length;
        setSelectedChannel(filteredChannels[prevIdx]);
        setPage(Math.floor(prevIdx / PAGE_SIZE));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredChannels, selectedChannel, macAddress, channels.length, showSettings, refreshFromServer]);

  function toggleFavorite(url: string) {
    const next = favorites.includes(url)
      ? favorites.filter((u) => u !== url)
      : [...favorites, url];
    setFavorites(next);
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  function toggleLiteMode() {
    const next = !liteMode;
    setLiteMode(next);
    try {
      localStorage.setItem(LITE_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  }

  async function toggleAutoUpdate() {
    const next = !autoUpdate;
    setAutoUpdate(next);
    try {
      localStorage.setItem(AUTO_UPDATE_KEY, next ? "1" : "0");
      if (window.smartKsDesktop) {
        await window.smartKsDesktop.setAutoUpdate(next);
      }
    } catch {
      // ignore
    }
  }

  async function handleCheckUpdates() {
    setCheckingUpdate(true);
    setUpdateStatus(null);
    setPendingUpdateUrl(null);
    try {
      if (window.smartKsDesktop) {
        const res = await window.smartKsDesktop.checkForUpdate();
        if (res.hasUpdate && res.downloadUrl) {
          setUpdateStatus(`Update available: v${res.latestVersion} (installed: v${res.currentVersion})`);
          setPendingUpdateUrl(res.downloadUrl);
        } else {
          setUpdateStatus(`Smart KS v${res.currentVersion} is up to date.`);
        }
      } else {
        const res = await fetch("/api/version");
        const data = await res.json();
        if (data.version && data.version !== WEB_VERSION) {
          setUpdateStatus(`New version v${data.version} available. Refresh to update.`);
        } else {
          setUpdateStatus(`Smart KS v${WEB_VERSION} is up to date.`);
        }
      }
    } catch {
      setUpdateStatus("Could not reach update server.");
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function handleInstallDesktopUpdate() {
    if (!pendingUpdateUrl || !window.smartKsDesktop) return;
    setUpdateStatus("Downloading update installer...");
    await window.smartKsDesktop.installUpdate(pendingUpdateUrl);
    setUpdateStatus("Installer downloaded and opened.");
  }

  async function loadPublicDemo() {
    await loadPlaylist({
      id: "demo",
      name: "Public Free Albanian TV",
      sourceType: "m3u_url",
      m3uUrl: "https://iptv-org.github.io/iptv/languages/sqi.m3u",
      updatedAt: new Date().toISOString(),
    });
  }

  const myListUrl = `${origin}/mylist?mac=${encodeURIComponent(macAddress)}`;

  const settingsModal = showSettings ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0A0A0D] p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-4">
          <div>
            <h2 className="text-[16px] font-semibold text-white">Settings</h2>
            <p className="text-[12px] text-zinc-500 font-mono">Smart KS v{appVersion}</p>
          </div>
          <button
            onClick={() => setShowSettings(false)}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Auto-Update Toggle */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050507] p-4">
          <div>
            <div className="text-[13px] font-medium text-white">Automatic Updates</div>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Automatically download and apply new Smart KS versions when released.
            </p>
          </div>
          <button
            type="button"
            onClick={toggleAutoUpdate}
            role="switch"
            aria-checked={autoUpdate}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
              autoUpdate ? "bg-white" : "bg-zinc-800"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition ${
                autoUpdate ? "translate-x-6 bg-black" : "translate-x-1 bg-zinc-400"
              }`}
            />
          </button>
        </div>

        {/* Low-RAM Lite Mode Toggle */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050507] p-4">
          <div>
            <div className="text-[13px] font-medium text-white">Low-RAM Lite Mode</div>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Hides channel logos for faster performance on older TVs and 1GB RAM boxes.
            </p>
          </div>
          <button
            type="button"
            onClick={toggleLiteMode}
            role="switch"
            aria-checked={liteMode}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
              liteMode ? "bg-white" : "bg-zinc-800"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition ${
                liteMode ? "translate-x-6 bg-black" : "translate-x-1 bg-zinc-400"
              }`}
            />
          </button>
        </div>

        {/* Device MAC & Manual Update Check */}
        <div className="rounded-xl border border-white/[0.08] bg-[#050507] p-4 space-y-3">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-zinc-400">Device MAC</span>
            <span className="font-mono text-zinc-200">{macAddress || "--"}</span>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={handleCheckUpdates}
              disabled={checkingUpdate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-[12px] font-medium text-zinc-100 hover:bg-white/[0.08] transition disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
              {checkingUpdate ? "Checking..." : "Check for Updates"}
            </button>

            {pendingUpdateUrl && (
              <button
                type="button"
                onClick={handleInstallDesktopUpdate}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-[12px] font-medium text-black hover:bg-zinc-200 transition"
              >
                <Download className="h-3.5 w-3.5" />
                Install Update
              </button>
            )}
          </div>

          {updateStatus && (
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>{updateStatus}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  ) : null;

  // Minimalist MAC Pairing Screen
  if (channels.length === 0 || showMacOverlay) {
    return (
      <div className="min-h-screen bg-[#050507] text-zinc-100 flex flex-col">
        {settingsModal}
        <header className="flex h-16 items-center justify-between border-b border-white/[0.07] px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-400 hover:text-white transition"
              title="Home"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <Logo size={26} />
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-[12px] font-medium text-zinc-300 hover:text-white transition"
            >
              <Settings className="h-3.5 w-3.5" />
              Settings
            </button>
            {channels.length > 0 && (
              <button
                onClick={() => setShowMacOverlay(false)}
                className="rounded-lg border border-white/[0.12] bg-white/[0.05] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-white/[0.1] transition"
              >
                Return to Player
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-3xl flex-1 items-center justify-center p-6">
          <div className="grid w-full gap-8 rounded-2xl border border-white/[0.09] bg-[#0A0A0D] p-7 sm:p-10 md:grid-cols-[210px_1fr] items-center">
            <div className="mx-auto flex flex-col items-center rounded-xl bg-white p-4">
              {macAddress ? (
                <QRCodeSVG value={myListUrl} size={172} level="M" />
              ) : (
                <div className="h-[172px] w-[172px] animate-pulse rounded bg-zinc-200" />
              )}
            </div>

            <div className="space-y-5">
              <div>
                <div className="inline-flex items-center gap-2 text-[11px] font-medium text-zinc-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Waiting for playlist · Press 0 to reload
                </div>
                <h1 className="mt-2 text-2xl font-semibold tracking-[-0.03em] text-white">
                  Device MAC Address
                </h1>
                <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-400">
                  Open <span className="font-mono text-zinc-200">{origin}/mylist</span> on your
                  phone or browser, enter this MAC, and send your M3U, M3U Plus, or Xtream list.
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.1] bg-[#050507] px-5 py-4 text-center">
                <div className="font-mono text-2xl sm:text-[28px] font-semibold tracking-[0.08em] text-white">
                  {macAddress || "--:--:--:--:--:--"}
                </div>
              </div>

              {loadError && (
                <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.08] px-3.5 py-2.5 text-[12px] text-rose-300">
                  {loadError}
                </div>
              )}

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  onClick={loadPublicDemo}
                  disabled={loadingChannels}
                  className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13px] font-medium text-black transition hover:bg-zinc-200 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  {loadingChannels ? "Loading..." : "Try Free Public Channels"}
                </button>
                <Link
                  href={`/mylist?mac=${encodeURIComponent(macAddress)}`}
                  className="inline-flex items-center rounded-xl border border-white/[0.12] bg-white/[0.03] px-4 py-2.5 text-[13px] font-medium text-zinc-200 transition hover:bg-white/[0.07]"
                >
                  Open My List
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[#050507] text-zinc-100 overflow-hidden">
      {settingsModal}
      {/* Minimal Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/[0.07] bg-[#050507] px-4">
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-400 hover:text-white transition"
            title="Toggle Sidebar (S)"
          >
            {sidebarOpen ? (
              <PanelLeftClose className="h-4 w-4" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" />
            )}
          </button>

          <Link href="/" className="hidden sm:inline-flex">
            <Logo size={24} />
          </Link>

          <div className="hidden md:flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-0.5 ml-2">
            {(
              [
                { id: "all", label: "All" },
                { id: "live", label: "Live" },
                { id: "movie", label: "Movies" },
                { id: "series", label: "Series" },
                { id: "favorites", label: "Saved" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveKind(tab.id);
                  setPage(0);
                }}
                className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition ${
                  activeKind === tab.id
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Search..."
              className="w-28 sm:w-44 rounded-lg border border-white/[0.08] bg-[#0A0A0D] pl-8 pr-3 py-1.5 text-[12px] text-white placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
            />
          </div>

          <button
            onClick={toggleLiteMode}
            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${
              liteMode
                ? "border-white/30 bg-white text-black"
                : "border-white/[0.08] bg-[#0A0A0D] text-zinc-400 hover:text-white"
            }`}
            title="Low-RAM Fast Mode"
          >
            <Zap className="h-3 w-3" />
            <span className="hidden lg:inline">Lite</span>
          </button>

          <button
            onClick={() => setShowSettings(true)}
            className="rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1.5 text-zinc-400 hover:text-white transition"
            title="Settings & Auto-Update"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() => macAddress && refreshFromServer(macAddress, true)}
            className="rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1.5 text-zinc-400 hover:text-white transition"
            title="Reload Playlist (0)"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingChannels ? "animate-spin" : ""}`} />
          </button>

          <button
            onClick={() => setShowMacOverlay(true)}
            className="hidden sm:inline-flex rounded-lg border border-white/[0.08] bg-[#0A0A0D] px-2.5 py-1.5 font-mono text-[11px] text-zinc-300 hover:border-white/20 hover:text-white transition"
            title="Device MAC Address"
          >
            {macAddress}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex flex-1 overflow-hidden">
        {sidebarOpen && (
          <aside className="flex w-72 shrink-0 flex-col border-r border-white/[0.07] bg-[#070709]">
            <div className="border-b border-white/[0.07] p-2.5">
              <select
                value={selectedGroup}
                onChange={(e) => {
                  setSelectedGroup(e.target.value);
                  setPage(0);
                }}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0C0C10] px-3 py-1.5 text-[12px] font-medium text-zinc-200 focus:border-white/25 focus:outline-none"
              >
                {groups.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {visibleChannels.map((ch) => {
                const isSelected = selectedChannel?.id === ch.id;
                const isFav = favorites.includes(ch.url);
                return (
                  <div
                    key={ch.id}
                    onClick={() => setSelectedChannel(ch)}
                    className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12px] ${
                      isSelected
                        ? "bg-white/[0.1] text-white"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {!liteMode && ch.logo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={ch.logo}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="h-6 w-6 rounded bg-black/50 object-contain shrink-0"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = "none";
                          }}
                        />
                      ) : (
                        <div className="flex h-6 w-6 items-center justify-center rounded bg-white/[0.05] text-[9px] font-mono text-zinc-500 shrink-0">
                          {ch.channelNumber || "TV"}
                        </div>
                      )}
                      <div className="truncate">
                        <div className="font-medium truncate">{ch.name}</div>
                        <div className="text-[10px] text-zinc-500 truncate">{ch.group}</div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavorite(ch.url);
                      }}
                      className={`p-1 rounded ${
                        isFav
                          ? "text-white"
                          : "text-zinc-600 opacity-0 group-hover:opacity-100 hover:text-zinc-300"
                      }`}
                    >
                      <Star className={`h-3.5 w-3.5 ${isFav ? "fill-current" : ""}`} />
                    </button>
                  </div>
                );
              })}
              {visibleChannels.length === 0 && (
                <div className="p-6 text-center text-[12px] text-zinc-500">
                  No matching channels.
                </div>
              )}
            </div>

            <div className="border-t border-white/[0.07] px-3 py-2 text-[10px] font-mono text-zinc-500 flex items-center justify-between">
              <span>
                {filteredChannels.length} · {playlistFormat.toUpperCase()}
              </span>
              {totalPages > 1 ? (
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    disabled={safePage === 0}
                    className="rounded p-0.5 hover:bg-white/10 disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span>
                    {safePage + 1}/{totalPages}
                  </span>
                  <button
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    disabled={safePage >= totalPages - 1}
                    className="rounded p-0.5 hover:bg-white/10 disabled:opacity-30"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <span>↑/↓ · 0 reload</span>
              )}
            </div>
          </aside>
        )}

        <main className="flex-1 p-3 sm:p-4 bg-[#050507]">
          {selectedChannel ? (
            <VideoPlayer
              url={selectedChannel.url}
              title={selectedChannel.name}
              group={selectedChannel.group}
              userAgent={selectedChannel.userAgent}
              referer={selectedChannel.referer}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-xl border border-white/[0.07] bg-[#08080B] text-[13px] text-zinc-500">
              Select a channel
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
