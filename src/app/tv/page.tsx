"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { VideoPlayer } from "@/components/VideoPlayer";
import { Channel, ContentKind, PlaylistConfig } from "@/lib/types";
import {
  Tv,
  Film,
  Clapperboard,
  Star,
  Search,
  RefreshCw,
  ArrowLeft,
  Sparkles,
  Radio,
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
  const [origin, setOrigin] = useState("https://smartks.app");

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

  // Poll for playlist uploads while waiting on the MAC screen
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

  // TV Remote / Keyboard D-Pad + "0" to reload playlist just like Smart IPTV
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (document.activeElement?.tagName === "INPUT") return;
      if (e.key === "0" && macAddress) {
        e.preventDefault();
        void refreshFromServer(macAddress);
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
  }, [filteredChannels, selectedChannel, macAddress, refreshFromServer]);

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

  // MAC Address Screen (just like Smart IPTV)
  if (channels.length === 0 || showMacOverlay) {
    return (
      <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
        <header className="flex items-center justify-between border-b border-zinc-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-400 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <span className="text-lg font-bold text-white">Smart KS</span>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400 border border-emerald-500/20">
              100% Free
            </span>
          </div>
          {channels.length > 0 && (
            <button
              onClick={() => setShowMacOverlay(false)}
              className="rounded-lg bg-zinc-800 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-700"
            >
              Back to Channels
            </button>
          )}
        </header>

        <main className="mx-auto flex w-full max-w-4xl flex-1 items-center justify-center p-6">
          <div className="grid w-full gap-8 rounded-3xl border border-zinc-800 bg-zinc-900/70 p-8 md:grid-cols-2 items-center shadow-2xl">
            <div className="flex flex-col items-center justify-center rounded-2xl bg-white p-6">
              {macAddress ? (
                <QRCodeSVG value={myListUrl} size={200} level="M" />
              ) : (
                <div className="h-[200px] w-[200px] animate-pulse rounded-xl bg-zinc-200" />
              )}
              <p className="mt-3 text-xs font-medium text-zinc-600">
                Scan to open /mylist with your MAC
              </p>
            </div>

            <div className="space-y-5">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/15 px-3 py-1 text-xs font-semibold text-indigo-300 border border-indigo-500/20">
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                  Waiting for playlist...
                </span>
                <h1 className="mt-3 text-2xl font-extrabold text-white">
                  Your TV MAC Address
                </h1>
                <p className="mt-1.5 text-sm text-zinc-400">
                  Go to <code className="text-cyan-300">{origin}/mylist</code> on your phone or PC,
                  enter this MAC Address, and send your M3U or Xtream playlist:
                </p>
              </div>

              <div className="rounded-2xl border border-zinc-700 bg-zinc-950 p-5 text-center">
                <div className="text-[11px] uppercase tracking-widest text-zinc-500">
                  MAC Address
                </div>
                <div className="mt-1.5 font-mono text-2xl sm:text-3xl font-black tracking-wider text-cyan-300">
                  {macAddress || "--:--:--:--:--:--"}
                </div>
                <div className="mt-2 text-[11px] text-zinc-500">
                  Press <kbd className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300">0</kbd> on
                  remote anytime to reload
                </div>
              </div>

              {loadError && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                  {loadError}
                </div>
              )}

              <div className="flex flex-wrap gap-3">
                <button
                  onClick={loadPublicDemo}
                  disabled={loadingChannels}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
                >
                  <Sparkles className="h-4 w-4" />
                  {loadingChannels ? "Loading..." : "Try Public Albanian TV (Free)"}
                </button>
                <Link
                  href={`/mylist?mac=${encodeURIComponent(macAddress)}`}
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
                >
                  Open My List Here
                </Link>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 bg-zinc-950 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <Link
            href="/"
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:text-white"
            title="Back to Home"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <span className="font-bold text-white text-sm sm:text-base">Smart KS</span>

          <div className="hidden md:flex items-center gap-1 rounded-xl bg-zinc-900 p-1 border border-zinc-800">
            {(
              [
                { id: "all", label: "All", icon: Tv },
                { id: "live", label: "Live TV", icon: Radio },
                { id: "movie", label: "Movies", icon: Film },
                { id: "series", label: "Series", icon: Clapperboard },
                { id: "favorites", label: "Favorites", icon: Star },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveKind(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeKind === tab.id
                      ? "bg-indigo-500 text-white"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search channels..."
              className="w-40 sm:w-56 rounded-lg border border-zinc-800 bg-zinc-900 pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <button
            onClick={() => macAddress && refreshFromServer(macAddress)}
            className="rounded-lg border border-zinc-800 bg-zinc-900 p-2 text-zinc-300 hover:text-white"
            title="Reload Playlist (Key: 0)"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingChannels ? "animate-spin" : ""}`} />
          </button>

          <button
            onClick={() => setShowMacOverlay(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-mono text-cyan-300 hover:bg-zinc-800"
            title="Show TV MAC Address"
          >
            {macAddress}
          </button>
        </div>
      </header>

      {/* Main 10-foot Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Category + Channel List */}
        <aside className="flex w-72 sm:w-80 flex-col border-r border-zinc-800 bg-zinc-950">
          <div className="border-b border-zinc-800 p-2.5">
            <select
              value={selectedGroup}
              onChange={(e) => setSelectedGroup(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-white focus:border-indigo-500 focus:outline-none"
            >
              {groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredChannels.slice(0, 300).map((ch) => {
              const isSelected = selectedChannel?.id === ch.id;
              const isFav = favorites.includes(ch.url);
              return (
                <div
                  key={ch.id}
                  onClick={() => setSelectedChannel(ch)}
                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-xs transition ${
                    isSelected
                      ? "bg-indigo-500/20 border border-indigo-500/50 text-white"
                      : "hover:bg-zinc-900 text-zinc-300 border border-transparent"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {ch.logo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={ch.logo}
                        alt=""
                        className="h-7 w-7 rounded-md bg-zinc-900 object-contain shrink-0"
                        onError={(e) => {
                          (e.target as HTMLImageElement).style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="flex h-7 w-7 items-center justify-center rounded-md bg-zinc-900 text-[10px] font-bold text-zinc-500 shrink-0">
                        TV
                      </div>
                    )}
                    <div className="truncate">
                      <div className="font-semibold truncate">{ch.name}</div>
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
                      isFav ? "text-amber-400" : "text-zinc-600 opacity-0 group-hover:opacity-100"
                    }`}
                  >
                    <Star className="h-3.5 w-3.5 fill-current" />
                  </button>
                </div>
              );
            })}
            {filteredChannels.length === 0 && (
              <div className="p-6 text-center text-xs text-zinc-500">
                No channels match your filter.
              </div>
            )}
          </div>

          <div className="border-t border-zinc-800 px-3 py-2 text-[10px] text-zinc-500 flex justify-between">
            <span>{filteredChannels.length} channels</span>
            <span>↑ / ↓ Nav • 0 Reload</span>
          </div>
        </aside>

        {/* Video Stage */}
        <main className="flex-1 p-3 sm:p-5 bg-zinc-900/30">
          {selectedChannel ? (
            <VideoPlayer
              url={selectedChannel.url}
              title={selectedChannel.name}
              group={selectedChannel.group}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-950 text-sm text-zinc-500">
              Select a channel to start watching
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
