"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
} from "lucide-react";

const FAVORITES_KEY = "smartks_favorites";
const MAC_KEY = "smartks_mac_address";

export default function TVPlayerPage() {
  const [macAddress, setMacAddress] = useState<string>("");
  const [playlists, setPlaylists] = useState<PlaylistConfig[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [groups, setGroups] = useState<string[]>([]);
  const [activeKind, setActiveKind] = useState<"all" | ContentKind | "favorites">("all");
  const [selectedGroup, setSelectedGroup] = useState<string>("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedChannel, setSelectedChannel] = useState<Channel | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showMacOverlay, setShowMacOverlay] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [origin, setOrigin] = useState("https://smart-ks-b7us.vercel.app");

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
    async (mac: string) => {
      try {
        const res = await fetch(`/api/pair?mac=${encodeURIComponent(mac)}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.playlists && data.playlists.length > 0) {
          setPlaylists(data.playlists);
          setShowMacOverlay(false);
          void loadPlaylist(data.playlists[0]);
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
        } catch {
          // ignore
        }
        if (data.macAddress) {
          localStorage.setItem(MAC_KEY, data.macAddress);
          setMacAddress(data.macAddress);
          const loadedPlaylists = data.playlists || [];
          setPlaylists(loadedPlaylists);
          if (loadedPlaylists.length > 0) {
            void loadPlaylist(loadedPlaylists[0]);
          }
        }
      })
      .catch(() => {});
  }, [loadPlaylist]);

  useEffect(() => {
    if (!macAddress || playlists.length > 0) return;
    const interval = setInterval(() => {
      void refreshFromServer(macAddress);
    }, 4000);
    return () => clearInterval(interval);
  }, [macAddress, playlists.length, refreshFromServer]);

  const filteredChannels = useMemo(() => {
    return channels.filter((ch) => {
      if (activeKind === "favorites" && !favorites.includes(ch.url)) return false;
      if (activeKind !== "all" && activeKind !== "favorites" && ch.kind !== activeKind)
        return false;
      if (selectedGroup !== "All" && ch.group !== selectedGroup) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!ch.name.toLowerCase().includes(q) && !ch.group.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [channels, activeKind, selectedGroup, searchQuery, favorites]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (document.activeElement?.tagName === "INPUT") return;
      if (e.key === "0" && macAddress) {
        e.preventDefault();
        void refreshFromServer(macAddress);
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

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = filteredChannels[(idx + 1) % filteredChannels.length];
        setSelectedChannel(next);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prev =
          filteredChannels[(idx - 1 + filteredChannels.length) % filteredChannels.length];
        setSelectedChannel(prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filteredChannels, selectedChannel, macAddress, channels.length, refreshFromServer]);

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

  // Minimalist MAC Pairing Screen
  if (channels.length === 0 || showMacOverlay) {
    return (
      <div className="min-h-screen bg-[#050507] text-zinc-100 flex flex-col">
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
          {channels.length > 0 && (
            <button
              onClick={() => setShowMacOverlay(false)}
              className="rounded-lg border border-white/[0.12] bg-white/[0.05] px-3.5 py-1.5 text-[12px] font-medium text-white hover:bg-white/[0.1] transition"
            >
              Return to Player
            </button>
          )}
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
                  phone or browser, enter this MAC, and send your M3U or Xtream playlist.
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
                onClick={() => setActiveKind(tab.id)}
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
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search..."
              className="w-36 sm:w-52 rounded-lg border border-white/[0.08] bg-[#0A0A0D] pl-8 pr-3 py-1.5 text-[12px] text-white placeholder:text-zinc-500 focus:border-white/25 focus:outline-none"
            />
          </div>

          <button
            onClick={() => macAddress && refreshFromServer(macAddress)}
            className="rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1.5 text-zinc-400 hover:text-white transition"
            title="Reload Playlist (0)"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingChannels ? "animate-spin" : ""}`} />
          </button>

          <button
            onClick={() => setShowMacOverlay(true)}
            className="rounded-lg border border-white/[0.08] bg-[#0A0A0D] px-2.5 py-1.5 font-mono text-[11px] text-zinc-300 hover:border-white/20 hover:text-white transition"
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
                onChange={(e) => setSelectedGroup(e.target.value)}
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
              {filteredChannels.slice(0, 400).map((ch) => {
                const isSelected = selectedChannel?.id === ch.id;
                const isFav = favorites.includes(ch.url);
                return (
                  <div
                    key={ch.id}
                    onClick={() => setSelectedChannel(ch)}
                    className={`group flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[12px] transition ${
                      isSelected
                        ? "bg-white/[0.1] text-white"
                        : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {ch.logo ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={ch.logo}
                          alt=""
                          className="h-6 w-6 rounded bg-black/50 object-contain shrink-0"
                          onError={(e) => {
                            (e.target as HTMLImageElement).style.display = "none";
                          }}
                        />
                      ) : (
                        <div className="flex h-6 w-6 items-center justify-center rounded bg-white/[0.05] text-[9px] font-mono text-zinc-500 shrink-0">
                          TV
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
                      className={`p-1 rounded transition ${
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
              {filteredChannels.length === 0 && (
                <div className="p-6 text-center text-[12px] text-zinc-500">
                  No matching channels.
                </div>
              )}
            </div>

            <div className="border-t border-white/[0.07] px-3 py-2 text-[10px] font-mono text-zinc-500 flex justify-between">
              <span>{filteredChannels.length} channels</span>
              <span>↑/↓ · 0 reload · S hide</span>
            </div>
          </aside>
        )}

        <main className="flex-1 p-3 sm:p-4 bg-[#050507]">
          {selectedChannel ? (
            <VideoPlayer
              url={selectedChannel.url}
              title={selectedChannel.name}
              group={selectedChannel.group}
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
