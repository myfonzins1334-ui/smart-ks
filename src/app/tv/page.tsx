"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  VideoPlayer,
  type AspectMode,
  type QualityMode,
  type StreamFormatMode,
} from "@/components/VideoPlayer";
import { Logo } from "@/components/Logo";
import {
  buildXtreamM3UUrl,
  decompressM3uTextBrowser,
  normalizeInputHttpUrl,
  parseM3UText,
} from "@/lib/m3u";
import { PUBLIC_PACKS } from "@/lib/publicPacks";
import { Channel, ContentKind, PlaylistConfig } from "@/lib/types";
import {
  Star,
  Search,
  RefreshCw,
  ArrowLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Zap,
  ChevronLeft,
  ChevronRight,
  Settings,
  X,
  Download,
  Check,
  Globe,
  Lock,
} from "lucide-react";

const FAVORITES_KEY = "smartks_favorites";
const MAC_KEY = "smartks_mac_address";
const LITE_KEY = "smartks_lite_mode";
const AUTO_UPDATE_KEY = "smartks_auto_update";
const AUTO_SKIP_KEY = "smartks_auto_skip";
const QUALITY_KEY = "smartks_quality_mode";
const STREAM_FORMAT_KEY = "smartks_stream_format";
const ASPECT_KEY = "smartks_aspect_mode";
const WEB_VERSION = "2.0.10";
const PAGE_SIZE = 60;

function normalizeChannelVariantKey(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[⁴ᴷᴴᴰᶠʰᵈᴱⱽᶜʳᵃʷ\u24B6-\u24E9]+/gu, " ")
    .replace(/\b(4k|uhd|fhd|hd|sd|hevc|h265|h264|avc|raw|backup|hdr|sdr|50fps|60fps)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function compareSemver(a: string, b: string): number {
  const pa = String(a).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

interface UpdateInfoPayload {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  notes?: string;
  downloadUrl: string | null;
}

interface DesktopBridge {
  version: string;
  platform: string;
  proxyBaseUrl?: string;
  fetchM3u?: (rawUrl: string) => Promise<string>;
  setPlaybackActive?: (active: boolean) => void;
  getAutoUpdate: () => Promise<boolean>;
  setAutoUpdate: (enabled: boolean) => Promise<boolean>;
  checkForUpdate: () => Promise<UpdateInfoPayload>;
  installUpdate: (downloadUrl: string) => Promise<boolean>;
  onUpdateAvailable?: (cb: (info: UpdateInfoPayload) => void) => () => void;
  onUpdateProgress?: (cb: (progress: { percent: number }) => void) => () => void;
}

declare global {
  interface Window {
    smartKsDesktop?: DesktopBridge;
  }
}

export default function TVPlayerPage() {
  const [startupPhase, setStartupPhase] = useState<"prompt" | "loading_public" | "ready">("prompt");
  const [loadPercent, setLoadPercent] = useState(0);
  const [loadStepLabel, setLoadStepLabel] = useState("Preparing...");
  const [loadedPublicCount, setLoadedPublicCount] = useState(0);

  const [isAppMode, setIsAppMode] = useState(false);
  const [sourceMode, setSourceMode] = useState<"private" | "public">("private");
  const startupPhaseRef = useRef<"prompt" | "loading_public" | "ready">("prompt");
  const sourceModeRef = useRef<"private" | "public">("private");
  const registeringPublicRef = useRef(false);
  const [activePublicPack, setActivePublicPack] = useState<string>("all");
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
  const [autoSkipBroken, setAutoSkipBroken] = useState(false);
  const [qualityMode, setQualityMode] = useState<QualityMode>("max");
  const [streamFormat, setStreamFormat] = useState<StreamFormatMode>("auto");
  const [aspectMode, setAspectMode] = useState<AspectMode>("fit");
  const [digitZapOsd, setDigitZapOsd] = useState<string>("");
  const digitZapRef = useRef<string>("");
  const digitZapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [appVersion, setAppVersion] = useState(WEB_VERSION);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [pendingUpdateUrl, setPendingUpdateUrl] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateBanner, setUpdateBanner] = useState<{
    latestVersion: string;
    currentVersion: string;
    notes: string;
    downloadUrl: string | null;
    isDesktop: boolean;
  } | null>(null);
  const [updatingNow, setUpdatingNow] = useState(false);
  const [updateDownloadPct, setUpdateDownloadPct] = useState<number | null>(null);
  const dismissedUpdateRef = useRef<string>("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [loadingChannels, setLoadingChannels] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showMacOverlay, setShowMacOverlay] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [origin, setOrigin] = useState("https://smart-ks.vercel.app");
  const lastPlaylistStampRef = useRef<string>("");
  const initialPlaylistStampRef = useRef<string>("");
  const failedPlaylistStampRef = useRef<string>("");
  const failedPlaylistCooldownUntilRef = useRef<number>(0);
  const loadInFlightRef = useRef<{ key: string; promise: Promise<boolean>; token: object } | null>(null);
  const refreshInFlightRef = useRef<{ promise: Promise<void>; token: object } | null>(null);

  const loadPlaylist = useCallback((pl: PlaylistConfig): Promise<boolean> => {
    const reqKey = JSON.stringify([
      pl.sourceType,
      pl.m3uUrl || "",
      pl.xtreamHost || "",
      pl.xtreamUser || "",
      pl.m3uText?.length || 0,
    ]);
    if (loadInFlightRef.current && loadInFlightRef.current.key === reqKey) {
      return loadInFlightRef.current.promise;
    }

    const token = {};
    const promise = (async (): Promise<boolean> => {
      setLoadingChannels(true);
      setLoadError(null);
      setSourceMode("private");
      sourceModeRef.current = "private";
      try {
      // 1. Direct Home-IP fetch & local parse on Desktop (macOS / Windows) or inline M3U text:
      // Keeps M3U download + live stream 100% on the user's single home IP (zero cloud IP mismatch!)
      let parsedLocally: ReturnType<typeof parseM3UText> | null = null;
      if (pl.sourceType === "m3u_text" && pl.m3uText?.trim()) {
        try {
          const decodedText = await decompressM3uTextBrowser(pl.m3uText);
          parsedLocally = parseM3UText(decodedText, 25000);
        } catch {
          // Fall back to /api/m3u decompression on older TV browsers without DecompressionStream
        }
      } else if (typeof window !== "undefined" && window.smartKsDesktop?.fetchM3u) {
        const directUrl =
          pl.sourceType === "xtream"
            ? buildXtreamM3UUrl(
                normalizeInputHttpUrl(pl.xtreamHost ?? ""),
                pl.xtreamUser ?? "",
                pl.xtreamPass ?? ""
              )
            : normalizeInputHttpUrl(pl.m3uUrl ?? "");
        if (/^https?:\/\//i.test(directUrl)) {
          try {
            const rawM3U = await window.smartKsDesktop.fetchM3u(directUrl);
            if (rawM3U && (rawM3U.includes("#EXTM3U") || rawM3U.includes("#EXTINF"))) {
              parsedLocally = parseM3UText(rawM3U, 25000);
            }
          } catch (directErr) {
            const errMsg = directErr instanceof Error ? directErr.message : String(directErr || "");
            if (/\bHTTP\s+(401|403|404|405|458|459|511|512|513)\b/i.test(errMsg)) {
              setLoadError(
                /\b(458|459|511|512|513)\b/.test(errMsg)
                  ? `Provider blocked/rejected connection (${errMsg}). Check credentials/M3U URL parameters or close active streams on other apps/IPs.`
                  : `Provider rejected playlist (${errMsg}). Check credentials or expiration.`
              );
              return false;
            }
            // Fall back to cloud /api/m3u only on generic local transport errors
          }
        }
      }

      if (parsedLocally && parsedLocally.channels.length > 0) {
        setChannels(parsedLocally.channels);
        setGroups(["All", ...parsedLocally.groups]);
        setPlaylistFormat(parsedLocally.format || "m3u");
        setSelectedGroup("All");
        setActiveKind("all");
        setPage(0);
        setShowMacOverlay(false);
        setSelectedChannel(parsedLocally.channels[0]);
        return true;
      }

      // 2. Web / Smart TV (or Desktop fallback) via /api/m3u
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
      const rawText = await res.text();
      let data: {
        error?: string;
        channels?: Channel[];
        groups?: string[];
        format?: string;
      } = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        setLoadError(data.error || `Failed to load playlist (HTTP ${res.status}).`);
        return false;
      }
      const nextChannels = data.channels || [];
      setChannels(nextChannels);
      setGroups(["All", ...(data.groups || [])]);
      setPlaylistFormat(data.format || "m3u");
      setSelectedGroup("All");
      setActiveKind("all");
      setPage(0);
      setShowMacOverlay(false);
      if (nextChannels.length > 0) {
        setSelectedChannel(nextChannels[0]);
        return true;
      }
      setLoadError("Playlist loaded 0 playable channels.");
      return false;
    } catch {
      setLoadError("Network error loading playlist.");
      return false;
    } finally {
      setLoadingChannels(false);
      if (loadInFlightRef.current?.token === token) {
        loadInFlightRef.current = null;
      }
    }
    })();

    loadInFlightRef.current = { key: reqKey, promise, token };
    return promise;
  }, []);

  const loadPublicPack = useCallback(async (packId: string) => {
    setLoadingChannels(true);
    setLoadError(null);
    setSourceMode("public");
    setActivePublicPack(packId);
    try {
      const res = await fetch(`/api/public?pack=${encodeURIComponent(packId)}`);
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data.error || "Failed to load public channels.");
      } else {
        setChannels(data.channels || []);
        setGroups(["All", ...(data.groups || [])]);
        setPlaylistFormat("public");
        setSelectedGroup("All");
        setActiveKind("all");
        setPage(0);
        setShowMacOverlay(false);
        if (data.channels?.length > 0) {
          setSelectedChannel(data.channels[0]);
        }
      }
    } catch {
      setLoadError("Network error loading public channels.");
    } finally {
      setLoadingChannels(false);
    }
  }, []);

  // Registers ALL 5,000+ public channels with 4x parallel speed & strict 0% -> 100% blocking progress
  const registerAllPublicChannels = useCallback(async () => {
    if (registeringPublicRef.current) return;
    registeringPublicRef.current = true;
    startupPhaseRef.current = "loading_public";
    sourceModeRef.current = "public";
    setStartupPhase("loading_public");
    setLoadPercent(0);
    setLoadedPublicCount(0);
    setLoadStepLabel("Starting fast registration...");
    setLoadError(null);

    if (playlists.length > 0 && !lastPlaylistStampRef.current) {
      lastPlaylistStampRef.current = `${playlists[0].id}:${playlists[0].updatedAt}`;
    }

    const packResults: Array<Channel[]> = new Array(PUBLIC_PACKS.length).fill(null).map(() => []);
    let nextIdx = 0;
    let completed = 0;
    let liveCount = 0;

    try {
      const worker = async () => {
        while (true) {
          const i = nextIdx++;
          if (i >= PUBLIC_PACKS.length) return;
          const pack = PUBLIC_PACKS[i];
          setLoadStepLabel(`Registering ${pack.label} (${Math.min(completed + 1, PUBLIC_PACKS.length)}/${PUBLIC_PACKS.length})...`);
          try {
            const res = await fetch(`/api/public?pack=${encodeURIComponent(pack.id)}`);
            if (res.ok) {
              const data = await res.json();
              const packChannels: Channel[] = Array.isArray(data.channels) ? data.channels : [];
              packResults[i] = packChannels;
              liveCount += packChannels.length;
            }
          } catch {
            // Continue to remaining packs if one pack fails
          }
          completed += 1;
          const pct = Math.round((completed / PUBLIC_PACKS.length) * 100);
          setLoadPercent(pct);
          setLoadedPublicCount(liveCount);
        }
      };

      const concurrency = Math.min(4, PUBLIC_PACKS.length);
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      // Deduplicate & preserve clean deterministic pack order
      const merged: Channel[] = [];
      const seenByUrl = new Set<string>();
      const orderedGroups: string[] = [];
      let counter = 1;

      for (let i = 0; i < PUBLIC_PACKS.length; i++) {
        const packLabel = PUBLIC_PACKS[i].label;
        let addedForPack = false;
        for (const ch of packResults[i]) {
          if (!ch.url || seenByUrl.has(ch.url)) continue;
          seenByUrl.add(ch.url);
          addedForPack = true;
          merged.push({
            ...ch,
            id: `pub-${counter++}`,
            group: packLabel,
          });
        }
        if (addedForPack) orderedGroups.push(packLabel);
      }

      setLoadedPublicCount(merged.length);
      setLoadStepLabel("Registration complete (100%)");
      setLoadPercent(100);

      // Brief hold at 100% so user clearly sees completion before entering player
      await new Promise((r) => setTimeout(r, 250));

      setSourceMode("public");
      setActivePublicPack("all");
      setChannels(merged);
      setGroups(["All", ...orderedGroups]);
      setPlaylistFormat("public");
      setSelectedGroup("All");
      setActiveKind("all");
      setPage(0);
      setShowMacOverlay(false);
      if (merged.length > 0) {
        setSelectedChannel(merged[0]);
      }
      startupPhaseRef.current = "ready";
      setStartupPhase("ready");
    } finally {
      registeringPublicRef.current = false;
    }
  }, [playlists]);

  const refreshFromServer = useCallback(
    (mac: string, force = false): Promise<void> => {
      if (refreshInFlightRef.current && !force) {
        return refreshInFlightRef.current.promise;
      }
      const token = {};
      const promise = (async () => {
        try {
          const res = await fetch(`/api/pair?mac=${encodeURIComponent(mac)}`, {
            cache: "no-store",
          });
          if (!res.ok) return;
          const data = await res.json();
          const incoming: PlaylistConfig[] = Array.isArray(data.playlists) ? data.playlists : [];
          if (incoming.length > 0) {
            const stamp = `${incoming[0].id}:${incoming[0].updatedAt}`;
            if (!force && startupPhaseRef.current === "loading_public") {
              return;
            }
            if (
              !force &&
              sourceModeRef.current === "public" &&
              initialPlaylistStampRef.current &&
              stamp === initialPlaylistStampRef.current
            ) {
              return;
            }
            if (
              !force &&
              stamp === failedPlaylistStampRef.current &&
              Date.now() < failedPlaylistCooldownUntilRef.current
            ) {
              return;
            }
            if (force || stamp !== lastPlaylistStampRef.current) {
              setPlaylists(incoming);
              const ok = await loadPlaylist(incoming[0]);
              if (ok) {
                lastPlaylistStampRef.current = stamp;
                failedPlaylistStampRef.current = "";
                failedPlaylistCooldownUntilRef.current = 0;
                startupPhaseRef.current = "ready";
                sourceModeRef.current = "private";
                setStartupPhase("ready");
                setShowMacOverlay(false);
              } else {
                failedPlaylistStampRef.current = stamp;
                failedPlaylistCooldownUntilRef.current = Date.now() + 45_000;
              }
            }
          } else if (lastPlaylistStampRef.current !== "") {
            lastPlaylistStampRef.current = "";
            initialPlaylistStampRef.current = "";
            setPlaylists([]);
            if (sourceModeRef.current === "private") {
              setChannels([]);
              setSelectedChannel(null);
            }
          }
        } catch {
          // ignore
        } finally {
          if (refreshInFlightRef.current?.token === token) {
            refreshInFlightRef.current = null;
          }
        }
      })();
      refreshInFlightRef.current = { promise, token };
      return promise;
    },
    [loadPlaylist]
  );

  const enterPrivateMode = useCallback(() => {
    startupPhaseRef.current = "ready";
    sourceModeRef.current = "private";
    setStartupPhase("ready");
    setSourceMode("private");
    if (playlists.length > 0) {
      const stamp = `${playlists[0].id}:${playlists[0].updatedAt}`;
      setShowMacOverlay(false);
      void loadPlaylist(playlists[0]).then((ok) => {
        if (ok) lastPlaylistStampRef.current = stamp;
      });
    } else {
      setChannels([]);
      setSelectedChannel(null);
      setShowMacOverlay(true);
      if (macAddress) {
        void refreshFromServer(macAddress, true);
      }
    }
  }, [playlists, loadPlaylist, macAddress, refreshFromServer]);

  // Initialize device MAC & settings (without bypassing the startup Yes/No choice!)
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
        const params = new URLSearchParams(window.location.search);
        const standalone =
          Boolean(window.smartKsDesktop) ||
          params.get("mode") === "app" ||
          window.matchMedia?.("(display-mode: standalone)").matches;
        setIsAppMode(standalone);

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
          if (savedAuto !== null) setAutoUpdate(savedAuto !== "0");
          const savedSkip = localStorage.getItem(AUTO_SKIP_KEY);
          if (savedSkip !== null) setAutoSkipBroken(savedSkip !== "0");
          const savedQuality = localStorage.getItem(QUALITY_KEY);
          if (savedQuality === "efficient" || savedQuality === "saver" || savedQuality === "max") {
            setQualityMode(savedQuality);
          }
          const savedFormat = localStorage.getItem(STREAM_FORMAT_KEY);
          if (savedFormat === "auto" || savedFormat === "hls" || savedFormat === "ts") {
            setStreamFormat(savedFormat);
          }
          const savedAspect = localStorage.getItem(ASPECT_KEY);
          if (savedAspect === "fit" || savedAspect === "fill" || savedAspect === "zoom") {
            setAspectMode(savedAspect);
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
            const stamp = `${loadedPlaylists[0].id}:${loadedPlaylists[0].updatedAt}`;
            initialPlaylistStampRef.current = stamp;
            if (startupPhaseRef.current === "ready" && sourceModeRef.current === "private") {
              void loadPlaylist(loadedPlaylists[0]).then((ok) => {
                if (ok) lastPlaylistStampRef.current = stamp;
              });
            }
          }
        }
      })
      .catch(() => {});
  }, [loadPlaylist]);

  // Real-time MAC sync across all states (Prompt, Public, and Private) — never stops after 5 min!
  useEffect(() => {
    if (!macAddress) return;
    const pollMs = playlists.length === 0 ? 5000 : 10000;
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void refreshFromServer(macAddress, false);
    }, pollMs);

    const onFocusOrVisible = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void refreshFromServer(macAddress, false);
      }
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [macAddress, playlists.length, refreshFromServer]);

  // Universal live Update Notification checker (Desktop, Web, Samsung Tizen, LG webOS)
  useEffect(() => {
    let unsubAvail: (() => void) | undefined;
    let unsubProgress: (() => void) | undefined;

    if (typeof window !== "undefined" && window.smartKsDesktop) {
      unsubAvail = window.smartKsDesktop.onUpdateAvailable?.((info) => {
        if (!info?.hasUpdate) return;
        if (dismissedUpdateRef.current === info.latestVersion) return;
        setPendingUpdateUrl(info.downloadUrl);
        setUpdateBanner({
          latestVersion: info.latestVersion,
          currentVersion: info.currentVersion,
          notes: info.notes || "Ultra-low latency playback & performance improvements.",
          downloadUrl: info.downloadUrl,
          isDesktop: true,
        });
      });
      unsubProgress = window.smartKsDesktop.onUpdateProgress?.(({ percent }) => {
        setUpdateDownloadPct(percent);
      });
    }

    if (!autoUpdate) {
      return () => {
        unsubAvail?.();
        unsubProgress?.();
      };
    }

    const checkCloudUpdate = async () => {
      try {
        if (window.smartKsDesktop) {
          const info = await window.smartKsDesktop.checkForUpdate();
          if (info.hasUpdate && info.downloadUrl && dismissedUpdateRef.current !== info.latestVersion) {
            setPendingUpdateUrl(info.downloadUrl);
            setUpdateBanner({
              latestVersion: info.latestVersion,
              currentVersion: info.currentVersion,
              notes: info.notes || "Ultra-low latency playback & performance improvements.",
              downloadUrl: info.downloadUrl,
              isDesktop: true,
            });
          }
          return;
        }

        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        const latest = String(data.version || "");
        if (
          latest &&
          compareSemver(latest, WEB_VERSION) > 0 &&
          dismissedUpdateRef.current !== latest
        ) {
          setUpdateBanner({
            latestVersion: latest,
            currentVersion: WEB_VERSION,
            notes: data.notes || "New features, faster streaming & bug fixes.",
            downloadUrl: null,
            isDesktop: false,
          });
        }
      } catch {
        // ignore network hiccups during background check
      }
    };

    const initialTimer = setTimeout(() => void checkCloudUpdate(), 3000);
    const interval = setInterval(() => void checkCloudUpdate(), 15 * 60 * 1000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      unsubAvail?.();
      unsubProgress?.();
    };
  }, [autoUpdate]);

  const filteredChannels = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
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
  }, [channels, activeKind, selectedGroup, deferredSearchQuery, favorites]);

  const totalPages = Math.max(1, Math.ceil(filteredChannels.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleChannels = useMemo(() => {
    const start = safePage * PAGE_SIZE;
    return filteredChannels.slice(start, start + PAGE_SIZE);
  }, [filteredChannels, safePage]);

  const selectNextChannel = useCallback(() => {
    if (!filteredChannels.length) return;
    const idx = selectedChannel
      ? filteredChannels.findIndex((c) => c.id === selectedChannel.id)
      : 0;
    const nextIdx = (idx + 1) % filteredChannels.length;
    setSelectedChannel(filteredChannels[nextIdx]);
    setPage(Math.floor(nextIdx / PAGE_SIZE));
  }, [filteredChannels, selectedChannel]);

  const selectedBackupUrls = useMemo(() => {
    if (!selectedChannel) return undefined;
    const merged = [...(selectedChannel.backupUrls ?? [])];
    const baseKey = normalizeChannelVariantKey(selectedChannel.name);
    if (baseKey.length >= 3) {
      for (const ch of channels) {
        if (ch.id === selectedChannel.id || ch.kind !== selectedChannel.kind) continue;
        if (ch.url === selectedChannel.url || merged.includes(ch.url)) continue;
        if (normalizeChannelVariantKey(ch.name) === baseKey) {
          merged.push(ch.url);
          if (merged.length >= 6) break;
        }
      }
    }
    return merged.length > 0 ? merged : undefined;
  }, [selectedChannel, channels]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (startupPhase !== "ready") return;
      if (document.activeElement?.tagName === "INPUT") return;
      const kc = e.keyCode;

      if (showSettings) {
        if (e.key === "Escape" || kc === 10009 || kc === 461) {
          e.preventDefault();
          setShowSettings(false);
        }
        return;
      }

      if ((e.key === "0" || kc === 48) && digitZapRef.current === "") {
        if (macAddress) {
          e.preventDefault();
          void refreshFromServer(macAddress, true);
        }
        return;
      }

      // Direct numeric channel zapping (1-9, plus 0 when typing multi-digit channel numbers)
      if (/^[0-9]$/.test(e.key) && filteredChannels.length > 0) {
        e.preventDefault();
        if (digitZapRef.current.length < 5) {
          digitZapRef.current += e.key;
        }
        setDigitZapOsd(`CH ${digitZapRef.current}`);
        if (digitZapTimerRef.current) clearTimeout(digitZapTimerRef.current);
        digitZapTimerRef.current = setTimeout(() => {
          const num = parseInt(digitZapRef.current, 10);
          digitZapRef.current = "";
          setDigitZapOsd("");
          if (!Number.isNaN(num) && num >= 1 && num <= filteredChannels.length) {
            const targetIdx = num - 1;
            setSelectedChannel(filteredChannels[targetIdx]);
            setPage(Math.floor(targetIdx / PAGE_SIZE));
          }
        }, 1000);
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
  }, [
    startupPhase,
    filteredChannels,
    selectedChannel,
    macAddress,
    channels.length,
    showSettings,
    refreshFromServer,
  ]);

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

  function toggleAutoSkip() {
    const next = !autoSkipBroken;
    setAutoSkipBroken(next);
    try {
      localStorage.setItem(AUTO_SKIP_KEY, next ? "1" : "0");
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
          dismissedUpdateRef.current = "";
          setUpdateBanner({
            latestVersion: res.latestVersion,
            currentVersion: res.currentVersion,
            notes: res.notes || "Performance improvements & ultra-low latency streaming.",
            downloadUrl: res.downloadUrl,
            isDesktop: true,
          });
        } else {
          setUpdateStatus(`Smart KS v${res.currentVersion} is up to date.`);
        }
      } else {
        const res = await fetch("/api/version", { cache: "no-store" });
        const data = await res.json();
        const latest = String(data.version || "");
        if (latest && compareSemver(latest, WEB_VERSION) > 0) {
          setUpdateStatus(`New version v${latest} available.`);
          dismissedUpdateRef.current = "";
          setUpdateBanner({
            latestVersion: latest,
            currentVersion: WEB_VERSION,
            notes: data.notes || "Performance improvements & ultra-low latency streaming.",
            downloadUrl: null,
            isDesktop: false,
          });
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
    setUpdatingNow(true);
    setUpdateDownloadPct(0);
    setUpdateStatus("Downloading update installer...");
    try {
      await window.smartKsDesktop.installUpdate(pendingUpdateUrl);
      setUpdateStatus("Installer downloaded and opened.");
    } catch {
      setUpdateStatus("Could not download installer. Try again.");
    } finally {
      setUpdatingNow(false);
    }
  }

  async function handleUpdateNow() {
    if (!updateBanner || updatingNow) return;
    setUpdatingNow(true);
    if (updateBanner.isDesktop && updateBanner.downloadUrl && window.smartKsDesktop) {
      setUpdateDownloadPct(0);
      try {
        await window.smartKsDesktop.installUpdate(updateBanner.downloadUrl);
        setUpdateBanner(null);
      } catch {
        setUpdateStatus("Update download failed. Try again from Settings.");
      } finally {
        setUpdatingNow(false);
      }
      return;
    }

    // Web / Smart TV (Samsung Tizen, LG webOS): instant cache-busting reload to newest cloud build
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("v", updateBanner.latestVersion);
    window.location.replace(nextUrl.toString());
  }

  function handleUpdateLater() {
    if (updateBanner) {
      dismissedUpdateRef.current = updateBanner.latestVersion;
    }
    setUpdateBanner(null);
  }

  const updateNotificationCard =
    updateBanner && startupPhase !== "loading_public" ? (
      <div
        role="dialog"
        aria-label="Update Available"
        className="fixed bottom-5 right-5 z-[60] w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl border border-white/[0.15] bg-[#0A0A0D]/95 p-5 shadow-2xl backdrop-blur-md space-y-3.5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Update Available · v{updateBanner.currentVersion} → v{updateBanner.latestVersion}
            </div>
            <h3 className="text-[15px] font-semibold text-white">
              Smart KS v{updateBanner.latestVersion} is ready
            </h3>
            <p className="text-[12px] leading-relaxed text-zinc-400">{updateBanner.notes}</p>
          </div>
          {!updatingNow && (
            <button
              type="button"
              onClick={handleUpdateLater}
              className="rounded-lg p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-white transition"
              title="Update Later"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {updatingNow && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[11px] text-zinc-300">
              <span>{updateBanner.isDesktop ? "Downloading installer..." : "Applying update..."}</span>
              {updateDownloadPct !== null && <span>{updateDownloadPct}%</span>}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
              <div
                className="h-full rounded-full bg-white transition-all duration-200"
                style={{ width: `${updateDownloadPct ?? 100}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={updatingNow}
            onClick={() => void handleUpdateNow()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-[12px] font-medium text-black hover:bg-zinc-200 transition disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-white/60"
          >
            <Download className="h-3.5 w-3.5" />
            {updatingNow ? "Updating..." : "Update Now"}
          </button>
          <button
            type="button"
            disabled={updatingNow}
            onClick={handleUpdateLater}
            className="flex-1 rounded-xl border border-white/[0.14] bg-white/[0.03] px-4 py-2.5 text-[12px] font-medium text-zinc-200 hover:bg-white/[0.08] transition disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-white/50"
          >
            Update Later
          </button>
        </div>
      </div>
    ) : null;

  // 1. STARTUP CHOICE SCREEN (Shown every time the app opens)
  if (startupPhase === "prompt") {
    return (
      <div className="min-h-screen bg-[#050507] text-zinc-100 flex flex-col items-center justify-center p-6">
        {updateNotificationCard}
        <div className="w-full max-w-lg rounded-2xl border border-white/[0.1] bg-[#0A0A0D] p-8 sm:p-10 text-center space-y-6 shadow-2xl">
          <div className="flex justify-center">
            <Logo size={42} showWordmark={false} />
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
              Load 5,000+ Free Public Channels?
            </h1>
            <p className="text-[13px] leading-relaxed text-zinc-400">
              Choose whether to register all 5,000+ free public live channels (Shqip, Sports,
              Movies, News, Music, Europe &amp; USA), or skip straight to your private M3U
              playlist sent via web.
            </p>
          </div>

          {macAddress && (
            <div className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#050507] px-3.5 py-1.5 font-mono text-[12px] text-zinc-300">
              <span className="text-zinc-500">MAC</span>
              <span>{macAddress}</span>
            </div>
          )}

          <div className="flex flex-col gap-3 pt-2">
            {playlists.length > 0 ? (
              <>
                <button
                  type="button"
                  autoFocus
                  onClick={enterPrivateMode}
                  className="w-full rounded-xl bg-white px-5 py-3.5 text-[14px] font-medium text-black transition hover:bg-zinc-200 focus:outline-none focus:ring-2 focus:ring-white/60"
                >
                  No — Open My Private M3U Channels
                </button>
                <button
                  type="button"
                  onClick={() => void registerAllPublicChannels()}
                  className="w-full rounded-xl border border-white/[0.14] bg-white/[0.03] px-5 py-3.5 text-[14px] font-medium text-zinc-100 transition hover:border-white/30 hover:bg-white/[0.07] focus:outline-none focus:ring-2 focus:ring-white/60"
                >
                  Yes — Register 5,000+ Free Channels
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  autoFocus
                  onClick={() => void registerAllPublicChannels()}
                  className="w-full rounded-xl bg-white px-5 py-3.5 text-[14px] font-medium text-black transition hover:bg-zinc-200 focus:outline-none focus:ring-2 focus:ring-white/60"
                >
                  Yes — Register 5,000+ Free Channels
                </button>
                <button
                  type="button"
                  onClick={enterPrivateMode}
                  className="w-full rounded-xl border border-white/[0.14] bg-white/[0.03] px-5 py-3.5 text-[14px] font-medium text-zinc-100 transition hover:border-white/30 hover:bg-white/[0.07] focus:outline-none focus:ring-2 focus:ring-white/60"
                >
                  No — Go Directly to My M3U (MAC Address)
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. STRICT BLOCKING 0% -> 100% REGISTRATION PROGRESS SCREEN
  if (startupPhase === "loading_public") {
    return (
      <div className="min-h-screen bg-[#050507] text-zinc-100 flex flex-col items-center justify-center p-6 select-none">
        <div className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#0A0A0D] p-8 sm:p-10 text-center space-y-6 shadow-2xl">
          <div className="flex justify-center">
            <Logo size={38} showWordmark={false} />
          </div>

          <div>
            <div className="font-mono text-5xl font-semibold tracking-tight text-white">
              {loadPercent}%
            </div>
            <p className="mt-2 text-[13px] font-medium text-zinc-300">{loadStepLabel}</p>
            <p className="mt-1 font-mono text-[11px] text-zinc-500">
              {loadedPublicCount.toLocaleString()} channels registered · Please wait until 100%
            </p>
          </div>

          <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-white transition-all duration-300"
              style={{ width: `${loadPercent}%` }}
            />
          </div>
        </div>
      </div>
    );
  }

  const myListUrl = `${origin}/mylist?mac=${encodeURIComponent(macAddress)}`;

  const settingsModal = showSettings ? (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#0A0A0D] p-6 shadow-2xl space-y-4">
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

        {/* Stream Quality & Low-Bitrate Max-Res ABR */}
        <div className="rounded-xl border border-white/[0.08] bg-[#050507] p-3.5 space-y-2.5">
          <div>
            <div className="text-[13px] font-medium text-white">Stream Quality &amp; Bitrate</div>
              <p className="mt-0.5 text-[11px] text-zinc-500">
                Max resolution &amp; 50/60fps hardware decoding by default; lower on slow Wi-Fi.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1">
              {(
                [
                  { id: "max", label: "Max 4K / 60fps" },
                  { id: "efficient", label: "Smart Auto" },
                  { id: "saver", label: "Saver 720p" },
                ] as const
              ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setQualityMode(opt.id);
                  try {
                    localStorage.setItem(QUALITY_KEY, opt.id);
                  } catch {
                    // ignore
                  }
                }}
                className={`rounded-md py-1.5 px-1 text-[11px] font-medium transition ${
                  qualityMode === opt.id
                    ? "bg-white text-black"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Stream Format (Auto / HLS / MPEG-TS) & Screen Ratio (Fit / Fill / Zoom) */}
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-white/[0.08] bg-[#050507] p-3 space-y-2">
            <div className="text-[12px] font-medium text-white">Stream Format</div>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1">
              {(
                [
                  { id: "auto", label: "Auto" },
                  { id: "hls", label: "HLS" },
                  { id: "ts", label: "TS" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setStreamFormat(opt.id);
                    try {
                      localStorage.setItem(STREAM_FORMAT_KEY, opt.id);
                    } catch {
                      // ignore
                    }
                  }}
                  className={`rounded-md py-1 text-[11px] font-medium transition ${
                    streamFormat === opt.id
                      ? "bg-white text-black"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#050507] p-3 space-y-2">
            <div className="text-[12px] font-medium text-white">Screen Ratio</div>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1">
              {(
                [
                  { id: "fit", label: "Fit" },
                  { id: "fill", label: "Fill" },
                  { id: "zoom", label: "Zoom" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setAspectMode(opt.id);
                    try {
                      localStorage.setItem(ASPECT_KEY, opt.id);
                    } catch {
                      // ignore
                    }
                  }}
                  className={`rounded-md py-1 text-[11px] font-medium transition ${
                    aspectMode === opt.id
                      ? "bg-white text-black"
                      : "text-zinc-400 hover:text-white"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Auto-Update */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050507] p-3.5">
          <div>
            <div className="text-[13px] font-medium text-white">Automatic Updates</div>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Automatically download and apply new Smart KS versions.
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

        {/* Auto-Skip Broken Streams */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050507] p-3.5">
          <div>
            <div className="text-[13px] font-medium text-white">Auto-Failover &amp; Skip Offline</div>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Tries backup mirrors first, then skips to next working channel automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={toggleAutoSkip}
            role="switch"
            aria-checked={autoSkipBroken}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
              autoSkipBroken ? "bg-white" : "bg-zinc-800"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full transition ${
                autoSkipBroken ? "translate-x-6 bg-black" : "translate-x-1 bg-zinc-400"
              }`}
            />
          </button>
        </div>

        {/* Low-RAM Lite Mode */}
        <div className="flex items-center justify-between gap-4 rounded-xl border border-white/[0.08] bg-[#050507] p-3.5">
          <div>
            <div className="text-[13px] font-medium text-white">Low-RAM Lite Mode</div>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Hides channel logos for maximum speed on older TVs.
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

        {/* Device MAC & Manual Check */}
        <div className="rounded-xl border border-white/[0.08] bg-[#050507] p-3.5 space-y-3">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-zinc-400">Device MAC</span>
            <span className="font-mono text-zinc-200">{macAddress || "--"}</span>
          </div>

          <div className="flex flex-wrap gap-2">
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

  // 3. DEVICE MAC ADDRESS SCREEN (when user chose Private M3U and no playlist is sent yet)
  if (channels.length === 0 || showMacOverlay) {
    return (
      <div className="min-h-screen bg-[#050507] text-zinc-100 flex flex-col">
        {settingsModal}
        {updateNotificationCard}
        <header className="flex h-16 items-center justify-between border-b border-white/[0.07] px-6">
          <div className="flex items-center gap-3">
            {!isAppMode && (
              <Link
                href="/"
                className="rounded-lg border border-white/[0.08] bg-white/[0.03] p-1.5 text-zinc-400 hover:text-white transition"
                title="Home"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
            )}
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
                className="rounded-lg bg-white px-3.5 py-1.5 text-[12px] font-medium text-black hover:bg-zinc-200 transition"
              >
                Return to Player
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-6 p-6">
          <div className="grid w-full gap-7 rounded-2xl border border-white/[0.09] bg-[#0A0A0D] p-7 sm:p-8 md:grid-cols-[190px_1fr] items-center">
            <div className="mx-auto flex flex-col items-center rounded-xl bg-white p-3.5">
              {macAddress ? (
                <QRCodeSVG value={myListUrl} size={156} level="M" />
              ) : (
                <div className="h-[156px] w-[156px] animate-pulse rounded bg-zinc-200" />
              )}
            </div>

            <div className="space-y-4">
              <div>
                <div className="inline-flex items-center gap-2 text-[11px] font-medium text-zinc-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Private Playlist · Synced live by MAC · Press 0 to reload
                </div>
                <h1 className="mt-1.5 text-2xl font-semibold tracking-[-0.03em] text-white">
                  Device MAC Address
                </h1>
                <p className="mt-1 text-[13px] leading-relaxed text-zinc-400">
                  Open <span className="font-mono text-zinc-200">{origin}/mylist</span> from your
                  phone or browser, enter this MAC, and send your M3U, M3U Plus, or Xtream list.
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.1] bg-[#050507] px-5 py-3.5 text-center">
                <div className="font-mono text-2xl sm:text-[26px] font-semibold tracking-[0.08em] text-white select-all">
                  {macAddress || "--:--:--:--:--:--"}
                </div>
              </div>

              {loadError && (
                <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.08] px-3.5 py-2.5 text-[12px] text-rose-300 space-y-2">
                  <div>{loadError}</div>
                  {!isAppMode && /(511|512|513|458|459|proxy)/i.test(loadError) && (
                    <Link
                      href="/downloads"
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25 transition"
                    >
                      <Download className="h-3 w-3" />
                      Download Desktop / Android App
                    </Link>
                  )}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => macAddress && refreshFromServer(macAddress, true)}
                  disabled={loadingChannels}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-[12px] font-medium text-black hover:bg-zinc-200 transition disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingChannels ? "animate-spin" : ""}`} />
                  Check Private Playlist (0)
                </button>
                <button
                  onClick={() => void registerAllPublicChannels()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.03] px-4 py-2 text-[12px] font-medium text-zinc-200 hover:bg-white/[0.07] transition"
                >
                  <Globe className="h-3.5 w-3.5" />
                  Load 5,000+ Public Channels
                </button>
                {!isAppMode && (
                  <Link
                    href={`/mylist?mac=${encodeURIComponent(macAddress)}`}
                    className="inline-flex items-center rounded-xl border border-white/[0.12] bg-white/[0.03] px-4 py-2 text-[12px] font-medium text-zinc-200 hover:bg-white/[0.07] transition"
                  >
                    Open My List
                  </Link>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // 4. MAIN PLAYER VIEW
  return (
    <div className="flex h-screen flex-col bg-[#050507] text-zinc-100 overflow-hidden">
      {settingsModal}
      {updateNotificationCard}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[0.07] bg-[#050507] px-4">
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

          {isAppMode ? (
            <button
              onClick={() => setShowMacOverlay(true)}
              className="hidden sm:inline-flex"
              title="Device MAC & Sources"
            >
              <Logo size={24} />
            </button>
          ) : (
            <Link href="/" className="hidden sm:inline-flex">
              <Logo size={24} />
            </Link>
          )}

          {/* Private MAC vs Public TV Switcher */}
          <div className="flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-0.5 ml-1">
            <button
              onClick={() => {
                sourceModeRef.current = "private";
                if (playlists.length > 0) {
                  lastPlaylistStampRef.current = `${playlists[0].id}:${playlists[0].updatedAt}`;
                  setShowMacOverlay(false);
                  void loadPlaylist(playlists[0]);
                } else {
                  setSourceMode("private");
                  setShowMacOverlay(true);
                  if (macAddress) void refreshFromServer(macAddress, true);
                }
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                sourceMode === "private"
                  ? "bg-white text-black"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Lock className="h-3 w-3" />
              Private
            </button>
            <button
              onClick={() => {
                if (sourceMode !== "public") {
                  void registerAllPublicChannels();
                }
              }}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                sourceMode === "public"
                  ? "bg-white text-black"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Globe className="h-3 w-3" />
              Public
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-0.5">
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
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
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

        <div className="flex items-center gap-1.5">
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
          </button>

          <button
            onClick={() => setShowSettings(true)}
            className="rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1.5 text-zinc-400 hover:text-white transition"
            title="Settings & Auto-Update"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() =>
              sourceMode === "public"
                ? activePublicPack === "all"
                  ? void registerAllPublicChannels()
                  : void loadPublicPack(activePublicPack)
                : macAddress && void refreshFromServer(macAddress, true)
            }
            className="rounded-lg border border-white/[0.08] bg-[#0A0A0D] p-1.5 text-zinc-400 hover:text-white transition"
            title="Reload (0)"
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

      <div className="flex flex-1 overflow-hidden">
        {sidebarOpen && (
          <aside className="flex w-72 shrink-0 flex-col border-r border-white/[0.07] bg-[#070709]">
            <div className="border-b border-white/[0.07] p-2.5 space-y-2">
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
                        <div className="text-[10px] text-zinc-500 truncate">
                          {ch.group}
                          {ch.backupUrls && ch.backupUrls.length > 0
                            ? ` · +${ch.backupUrls.length} backup`
                            : ""}
                        </div>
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

        <main className="relative flex-1 p-3 sm:p-4 bg-[#050507]">
          {digitZapOsd && (
            <div className="pointer-events-none absolute right-7 top-7 z-30 rounded-xl border border-white/20 bg-black/85 px-5 py-2.5 font-mono text-2xl font-semibold text-white shadow-2xl">
              {digitZapOsd}
            </div>
          )}
          {selectedChannel ? (
            <VideoPlayer
              url={selectedChannel.url}
              backupUrls={selectedBackupUrls}
              title={selectedChannel.name}
              group={selectedChannel.group}
              userAgent={selectedChannel.userAgent}
              referer={selectedChannel.referer}
              qualityMode={qualityMode}
              streamFormat={streamFormat}
              aspectMode={aspectMode}
              autoSkipBroken={autoSkipBroken}
              onNextChannel={selectNextChannel}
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
