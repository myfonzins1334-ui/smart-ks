"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import {
  Laptop,
  Monitor,
  Tv,
  Smartphone,
  Globe,
  Download,
  ArrowUpRight,
  CheckCircle2,
} from "lucide-react";

const REPO = "myfonzins1334-ui/smart-ks";
const RELEASES_BASE = `https://github.com/${REPO}/releases`;

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function DownloadsPage() {
  const [os, setOs] = useState<"macos" | "windows" | "other">("other");
  const [releaseTag, setReleaseTag] = useState<string | null>(null);
  const [assets, setAssets] = useState<ReleaseAsset[]>([]);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installedPwa, setInstalledPwa] = useState(false);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    fetch(`https://api.github.com/repos/${REPO}/releases/latest`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.tag_name) {
          setReleaseTag(data.tag_name);
          setAssets(Array.isArray(data.assets) ? data.assets : []);
        }
      })
      .catch(() => {})
      .finally(() => {
        const ua = navigator.userAgent.toLowerCase();
        if (ua.includes("mac")) setOs("macos");
        else if (ua.includes("win")) setOs("windows");
      });

    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstall);
  }, []);

  function findAsset(matcher: (name: string) => boolean): ReleaseAsset | undefined {
    return assets.find((a) => matcher(a.name.toLowerCase()));
  }

  const macArmAsset = findAsset((n) => (n.endsWith(".dmg") || (n.includes("macos") && n.endsWith(".zip"))) && (n.includes("arm64") || n.includes("apple")));
  const macIntelAsset = findAsset((n) => (n.endsWith(".dmg") || (n.includes("macos") && n.endsWith(".zip"))) && n.includes("x64"));
  const winSetupAsset = findAsset((n) => n.endsWith(".exe"));
  const samsungAsset = findAsset((n) => n.includes("samsung") && n.endsWith(".zip"));
  const lgAsset = findAsset((n) => n.includes("lg") && n.endsWith(".zip"));

  async function handleInstallPwa() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === "accepted") {
      setInstalledPwa(true);
      setInstallPrompt(null);
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#050507]">
      <Navbar />

      <main className="mx-auto w-full max-w-4xl flex-1 px-5 py-16 sm:px-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-10 border-b border-white/[0.08]">
          <div>
            <div className="text-[12px] font-mono text-zinc-500 mb-2">
              {releaseTag ? `Release ${releaseTag} · 24/7 Cloud Builds` : "24/7 Cloud Distribution"}
            </div>
            <h1 className="text-3xl font-semibold tracking-[-0.03em] text-white sm:text-4xl">
              Download Smart KS
            </h1>
            <p className="mt-2 text-[14px] text-zinc-400">
              Native desktop apps for MacBook and Windows PC, plus Smart TV packages.
            </p>
          </div>

          {installPrompt && !installedPwa && (
            <button
              onClick={handleInstallPwa}
              className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13px] font-medium text-black transition hover:bg-zinc-200 self-start sm:self-auto"
            >
              <Download className="h-4 w-4" />
              Install Instant Desktop App
            </button>
          )}
          {installedPwa && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-emerald-400">
              <CheckCircle2 className="h-4 w-4" /> App installed
            </span>
          )}
        </div>

        {/* Desktop Apps (macOS & Windows) */}
        <section className="mt-10">
          <h2 className="text-[12px] font-medium uppercase tracking-wider text-zinc-500 mb-4">
            Desktop Apps
          </h2>

          <div className="grid gap-4 md:grid-cols-2">
            {/* macOS */}
            <div
              id="macos"
              className={`rounded-2xl border p-6 flex flex-col justify-between bg-[#0A0A0D] transition ${
                os === "macos" ? "border-white/25" : "border-white/[0.08]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03]">
                      <Laptop className="h-5 w-5 text-white" />
                    </div>
                    <div>
                      <h3 className="text-[16px] font-semibold text-white">macOS (MacBook)</h3>
                      <p className="text-[12px] text-zinc-500">macOS 12+ · Apple Silicon &amp; Intel</p>
                    </div>
                  </div>
                  {os === "macos" && (
                    <span className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 text-[11px] text-zinc-200">
                      Recommended
                    </span>
                  )}
                </div>
                <p className="mt-4 text-[13px] leading-relaxed text-zinc-400">
                  Native standalone Mac app with hardware-accelerated playback, custom Smart KS
                  icon, and persistent MAC pairing.
                </p>
              </div>

              <div className="mt-6 flex flex-wrap gap-2.5">
                <a
                  href={macArmAsset?.browser_download_url || `${RELEASES_BASE}/latest`}
                  className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13px] font-medium text-black transition hover:bg-zinc-200"
                >
                  <Download className="h-4 w-4" />
                  Apple Silicon (Mac App)
                  {macArmAsset ? (
                    <span className="text-[11px] text-zinc-600">{formatBytes(macArmAsset.size)}</span>
                  ) : null}
                </a>
                {macIntelAsset && macIntelAsset.name !== macArmAsset?.name && (
                  <a
                    href={macIntelAsset.browser_download_url}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.03] px-3.5 py-2.5 text-[13px] font-medium text-zinc-200 transition hover:bg-white/[0.07]"
                  >
                    Intel Mac
                  </a>
                )}
              </div>
            </div>

            {/* Windows */}
            <div
              id="windows"
              className={`rounded-2xl border p-6 flex flex-col justify-between bg-[#0A0A0D] transition ${
                os === "windows" ? "border-white/25" : "border-white/[0.08]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03]">
                      <Monitor className="h-5 w-5 text-white" />
                    </div>
                    <div>
                      <h3 className="text-[16px] font-semibold text-white">Windows PC</h3>
                      <p className="text-[12px] text-zinc-500">Windows 10 &amp; 11 · 64-bit Installer</p>
                    </div>
                  </div>
                  {os === "windows" && (
                    <span className="rounded-full border border-white/15 bg-white/[0.06] px-2.5 py-0.5 text-[11px] text-zinc-200">
                      Recommended
                    </span>
                  )}
                </div>
                <p className="mt-4 text-[13px] leading-relaxed text-zinc-400">
                  Lightweight Windows desktop application. Opens directly in Smart KS Player mode
                  with keyboard navigation and fullscreen support.
                </p>
              </div>

              <div className="mt-6 flex flex-wrap gap-2.5">
                <a
                  href={winSetupAsset?.browser_download_url || `${RELEASES_BASE}/latest`}
                  className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13px] font-medium text-black transition hover:bg-zinc-200"
                >
                  <Download className="h-4 w-4" />
                  Windows Setup (.exe)
                  {winSetupAsset ? (
                    <span className="text-[11px] text-zinc-600">{formatBytes(winSetupAsset.size)}</span>
                  ) : null}
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* Smart TV & Streaming Devices */}
        <section className="mt-12">
          <h2 className="text-[12px] font-medium uppercase tracking-wider text-zinc-500 mb-4">
            Smart TV &amp; Streaming Boxes
          </h2>

          <div className="divide-y divide-white/[0.07] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0A0A0D]">
            {/* Samsung Tizen */}
            <div id="samsung" className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <Tv className="h-5 w-5 text-zinc-400 mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-[15px] font-semibold text-white">Samsung Smart TV (Tizen OS)</h3>
                  <p className="mt-1 text-[13px] text-zinc-400">
                    Unzip to a FAT32 USB flash drive and insert into your Samsung TV to install under My Apps.
                  </p>
                </div>
              </div>
              <a
                href={samsungAsset?.browser_download_url || `${RELEASES_BASE}/latest`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-[12px] font-medium text-white hover:bg-white/[0.09] transition shrink-0 self-start sm:self-center"
              >
                <Download className="h-3.5 w-3.5" />
                Tizen (.zip)
              </a>
            </div>

            {/* LG webOS */}
            <div id="lg" className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <Tv className="h-5 w-5 text-zinc-400 mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-[15px] font-semibold text-white">LG Smart TV (webOS)</h3>
                  <p className="mt-1 text-[13px] text-zinc-400">
                    Install via LG webOS Developer Mode (<code className="text-zinc-300">ares-package</code>) or LG Seller Lounge.
                  </p>
                </div>
              </div>
              <a
                href={lgAsset?.browser_download_url || `${RELEASES_BASE}/latest`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-[12px] font-medium text-white hover:bg-white/[0.09] transition shrink-0 self-start sm:self-center"
              >
                <Download className="h-3.5 w-3.5" />
                webOS (.zip)
              </a>
            </div>

            {/* Android TV / Fire TV */}
            <div id="android" className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <Smartphone className="h-5 w-5 text-zinc-400 mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-[15px] font-semibold text-white">Android TV / Android Box / Fire TV</h3>
                  <p className="mt-1 text-[13px] text-zinc-400">
                    Open <code className="text-zinc-300">/tv</code> directly in TV Browser or Downloader app for instant remote-ready playback.
                  </p>
                </div>
              </div>
              <Link
                href="/tv"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-[12px] font-medium text-white hover:bg-white/[0.09] transition shrink-0 self-start sm:self-center"
              >
                Open TV Mode
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {/* Web Browser */}
            <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <Globe className="h-5 w-5 text-zinc-400 mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-[15px] font-semibold text-white">Web Player (Zero Install)</h3>
                  <p className="mt-1 text-[13px] text-zinc-400">
                    Works instantly in Chrome, Safari, Edge, or any Smart TV browser.
                  </p>
                </div>
              </div>
              <Link
                href="/tv"
                className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-[12px] font-medium text-black hover:bg-zinc-200 transition shrink-0 self-start sm:self-center"
              >
                Launch Player
              </Link>
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between text-[12px] text-zinc-500">
            <span>All desktop &amp; TV packages are automatically built and published via GitHub Releases.</span>
            <a
              href={RELEASES_BASE}
              target="_blank"
              rel="noreferrer"
              className="text-zinc-300 hover:text-white inline-flex items-center gap-1 shrink-0 ml-4"
            >
              All releases <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </section>
      </main>
    </div>
  );
}
