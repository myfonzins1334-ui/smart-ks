import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import {
  Tv,
  QrCode,
  ShieldCheck,
  Zap,
  Download,
  Smartphone,
  MonitorPlay,
  Globe,
  CheckCircle2,
  ArrowRight,
} from "lucide-react";

export default function HomePage() {
  const platforms = [
    {
      name: "Android TV / Box / Fire TV",
      badge: "APK + Downloader",
      desc: "Optimized for Nvidia Shield, Mi Box, Firestick, and Android TVs with hardware decoding.",
      href: "/downloads#android",
      icon: Smartphone,
      accent: "from-emerald-500/20 to-teal-500/5 border-emerald-500/30",
    },
    {
      name: "Samsung Smart TV",
      badge: "Tizen OS (USB / Store)",
      desc: "Lightweight HTML5 + AVPlay widget compatible with J, K, M, N, Q, R, T, and newer series.",
      href: "/downloads#samsung",
      icon: Tv,
      accent: "from-blue-500/20 to-indigo-500/5 border-blue-500/30",
    },
    {
      name: "LG Smart TV",
      badge: "webOS (.ipk / Store)",
      desc: "Built for LG Magic Remote & D-Pad navigation with smooth HLS & MPEG-TS playback.",
      href: "/downloads#lg",
      icon: MonitorPlay,
      accent: "from-rose-500/20 to-pink-500/5 border-rose-500/30",
    },
    {
      name: "Web TV Player (Zero Install)",
      badge: "Instant Browser Mode",
      desc: "Open directly on any Smart TV browser, PC, Mac, or tablet without installing anything.",
      href: "/tv",
      icon: Globe,
      accent: "from-indigo-500/20 to-cyan-500/5 border-indigo-500/30",
    },
  ];

  const features = [
    {
      icon: QrCode,
      title: "QR & 6-Char Code Pairing",
      desc: "No more typing long URLs with a TV remote or exposing MAC addresses. Scan the QR on your TV and send your M3U or Xtream list in seconds.",
    },
    {
      icon: Zap,
      title: "Server-Optimized for Old TVs",
      desc: "Smart KS parses heavy 20,000+ channel M3U playlists on the server and streams clean JSON to your TV so low-RAM TVs never freeze.",
    },
    {
      icon: ShieldCheck,
      title: "100% Free & Privacy-First",
      desc: "No €5.49 activation fees, no subscriptions, no built-in channels. Optional PIN lock protects your playlist from unauthorized edits.",
    },
  ];

  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden border-b border-zinc-800/80 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-950/50 via-zinc-950 to-zinc-950">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
            <div className="max-w-3xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-1 text-xs font-medium text-indigo-300 mb-6">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                24/7 Online • Free Forever • Multi-Device IPTV Player
              </div>

              <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-6xl leading-[1.1]">
                Smart KS — The Free Player for{" "}
                <span className="bg-gradient-to-r from-indigo-400 via-cyan-300 to-emerald-300 bg-clip-text text-transparent">
                  Every Smart TV.
                </span>
              </h1>

              <p className="mt-5 text-base sm:text-lg text-zinc-400 leading-relaxed max-w-2xl">
                Stream your own M3U playlists and Xtream Codes on Android Box, Samsung Tizen, LG
                webOS, Fire TV, or directly in your browser. Zero activation fees, instant QR
                pairing, and a modern 10-foot TV interface.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link
                  href="/tv"
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-6 py-3.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/25 transition hover:bg-indigo-400"
                >
                  <MonitorPlay className="h-4 w-4" />
                  Launch Web TV Player
                </Link>
                <Link
                  href="/mylist"
                  className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-900/90 px-6 py-3.5 text-sm font-semibold text-zinc-100 transition hover:border-zinc-500 hover:bg-zinc-800"
                >
                  <QrCode className="h-4 w-4 text-cyan-400" />
                  Pair TV / Upload Playlist
                </Link>
                <Link
                  href="/downloads"
                  className="inline-flex items-center gap-2 rounded-xl px-4 py-3.5 text-sm font-medium text-zinc-300 transition hover:text-white"
                >
                  <Download className="h-4 w-4" />
                  Download APK / TV Packages
                  <ArrowRight className="h-4 w-4" />
                </Link>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-400">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  No Channels Included (Player Only)
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  M3U / M3U8 / Xtream Codes / EPG
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Full Remote D-Pad Support
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Supported Platforms */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <h2 className="text-2xl font-bold text-white sm:text-3xl">
                24/7 Download Center
              </h2>
              <p className="mt-2 text-sm text-zinc-400">
                Choose your TV or streaming device to get started in under 60 seconds.
              </p>
            </div>
            <Link
              href="/downloads"
              className="text-sm font-medium text-indigo-400 hover:text-indigo-300 inline-flex items-center gap-1"
            >
              View all installation guides <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {platforms.map((p) => {
              const Icon = p.icon;
              return (
                <Link
                  key={p.name}
                  href={p.href}
                  className={`group rounded-2xl border bg-gradient-to-b ${p.accent} p-5 transition hover:-translate-y-0.5 hover:shadow-xl`}
                >
                  <div className="flex items-center justify-between mb-4">
                    <div className="rounded-xl bg-zinc-900/90 p-2.5 border border-zinc-800">
                      <Icon className="h-5 w-5 text-white" />
                    </div>
                    <span className="rounded-full bg-zinc-900/80 px-2.5 py-1 text-[11px] font-medium text-zinc-300 border border-zinc-800">
                      {p.badge}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-white group-hover:text-indigo-300 transition">
                    {p.name}
                  </h3>
                  <p className="mt-2 text-xs text-zinc-400 leading-relaxed">{p.desc}</p>
                </Link>
              );
            })}
          </div>
        </section>

        {/* Features */}
        <section className="border-t border-zinc-800/80 bg-zinc-900/30">
          <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
            <h2 className="text-2xl font-bold text-white sm:text-3xl mb-10">
              Why Smart KS beats legacy players
            </h2>
            <div className="grid gap-6 md:grid-cols-3">
              {features.map((f) => {
                const Icon = f.icon;
                return (
                  <div
                    key={f.title}
                    className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-6"
                  >
                    <div className="mb-4 inline-flex rounded-xl bg-indigo-500/10 p-3 text-indigo-400 border border-indigo-500/20">
                      <Icon className="h-5 w-5" />
                    </div>
                    <h3 className="text-base font-bold text-white">{f.title}</h3>
                    <p className="mt-2 text-sm text-zinc-400 leading-relaxed">{f.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-800/80 py-8 text-center text-xs text-zinc-500">
        <div className="mx-auto max-w-6xl px-4">
          Smart KS is strictly a media player and does not provide, host, or sell any TV channels
          or copyrighted content.
        </div>
      </footer>
    </div>
  );
}
