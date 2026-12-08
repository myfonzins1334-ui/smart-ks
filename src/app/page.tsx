import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Logo } from "@/components/Logo";
import {
  ArrowUpRight,
  Monitor,
  Laptop,
  Tv,
  Smartphone,
  Globe,
  Download,
} from "lucide-react";

export default function HomePage() {
  const platforms = [
    {
      name: "macOS",
      subtitle: "Apple Silicon & Intel · .dmg",
      href: "/downloads#macos",
      icon: Laptop,
    },
    {
      name: "Windows",
      subtitle: "Windows 10 / 11 · .exe",
      href: "/downloads#windows",
      icon: Monitor,
    },
    {
      name: "Samsung TV",
      subtitle: "Tizen OS · USB Widget",
      href: "/downloads#samsung",
      icon: Tv,
    },
    {
      name: "LG TV",
      subtitle: "webOS · .ipk / Package",
      href: "/downloads#lg",
      icon: Tv,
    },
    {
      name: "Android TV & Box",
      subtitle: "Android 5–15 · Universal APK",
      href: "/downloads#android",
      icon: Smartphone,
    },
    {
      name: "Web Player",
      subtitle: "Any browser · Instant",
      href: "/tv",
      icon: Globe,
    },
  ];

  const principles = [
    {
      label: "01",
      title: "Free. No packages.",
      desc: "No activation fees, no subscriptions, no trials. Every screen and every feature stays free.",
    },
    {
      label: "02",
      title: "Synced by MAC address.",
      desc: "Each TV or computer receives its own unique MAC address. Send your M3U or Xtream list remotely from /mylist.",
    },
    {
      label: "03",
      title: "Pure media player.",
      desc: "Smart KS hosts zero channels or content. Lightweight server parsing keeps older Smart TVs fast and responsive.",
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#050507]">
      <Navbar />

      <main className="flex-1">
        {/* Hero */}
        <section className="mx-auto max-w-5xl px-5 pt-20 pb-16 sm:px-6 sm:pt-28 sm:pb-24">
          <div className="mx-auto max-w-2xl text-center">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.03] px-3.5 py-1 text-[12px] font-medium text-zinc-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Online 24/7 · macOS, Windows &amp; Smart TV
            </div>

            <h1 className="text-4xl font-semibold tracking-[-0.04em] text-white sm:text-[56px] sm:leading-[1.06]">
              One minimal player for every screen.
            </h1>

            <p className="mt-5 text-[15px] sm:text-[17px] leading-relaxed text-zinc-400">
              Stream your own M3U, M3U Plus, and Xtream playlists on 100+ Smart TVs, Android
              Boxes, MacBook, and Windows PC. Managed by MAC address — fast, minimal, and free.
            </p>

            <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
              <Link
                href="/downloads"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-[14px] font-medium text-black transition hover:bg-zinc-200"
              >
                <Download className="h-4 w-4" />
                Download App
              </Link>
              <Link
                href="/tv"
                className="inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.03] px-5 py-3 text-[14px] font-medium text-zinc-100 transition hover:border-white/25 hover:bg-white/[0.06]"
              >
                Launch Web Player
              </Link>
              <Link
                href="/mylist"
                className="inline-flex items-center gap-1 px-3 py-3 text-[14px] font-medium text-zinc-400 transition hover:text-white"
              >
                My List
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </div>
          </div>

          {/* Minimalist App Preview Frame */}
          <div className="mt-16 rounded-2xl border border-white/[0.09] bg-[#0A0A0D] p-2 shadow-[0_30px_100px_rgba(0,0,0,0.85)]">
            <div className="overflow-hidden rounded-xl border border-white/[0.06] bg-[#060608]">
              {/* Window Top Chrome */}
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                  <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                  <span className="h-2.5 w-2.5 rounded-full bg-white/15" />
                </div>
                <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-500">
                  <span>MAC</span>
                  <span className="text-zinc-300">54:4b:53:00:52:bd</span>
                </div>
                <div className="text-[11px] text-zinc-500">1080p · HLS</div>
              </div>

              {/* Minimal Split Preview */}
              <div className="grid md:grid-cols-[240px_1fr] min-h-[290px]">
                <div className="border-b md:border-b-0 md:border-r border-white/[0.06] p-3.5 space-y-1.5">
                  <div className="px-2.5 py-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                    Channels
                  </div>
                  {[
                    { name: "News HD", group: "Live TV", active: true },
                    { name: "Cinema One", group: "Movies", active: false },
                    { name: "Sport Arena 4K", group: "Sports", active: false },
                    { name: "Documentary", group: "Culture", active: false },
                    { name: "Music Lounge", group: "Music", active: false },
                  ].map((ch) => (
                    <div
                      key={ch.name}
                      className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-[12px] ${
                        ch.active
                          ? "bg-white/[0.09] text-white font-medium"
                          : "text-zinc-400"
                      }`}
                    >
                      <span>{ch.name}</span>
                      <span className="text-[10px] text-zinc-500">{ch.group}</span>
                    </div>
                  ))}
                </div>

                <div className="relative flex flex-col items-center justify-center p-10 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.04)_0%,transparent_70%)]">
                  <Logo size={48} showWordmark={false} />
                  <p className="mt-4 text-[13px] font-medium text-zinc-200">
                    Distraction-free playback
                  </p>
                  <p className="mt-1 text-[12px] text-zinc-500">
                    Remote D-Pad · Keyboard shortcuts · Instant MAC sync
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Platforms Matrix */}
        <section className="border-t border-white/[0.07]">
          <div className="mx-auto max-w-5xl px-5 py-20 sm:px-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
              <div>
                <h2 className="text-2xl font-semibold tracking-[-0.03em] text-white">
                  Built for every device
                </h2>
                <p className="mt-1.5 text-[14px] text-zinc-400">
                  Native desktop installers for MacBook and Windows, TV packages, and instant browser mode.
                </p>
              </div>
              <Link
                href="/downloads"
                className="text-[13px] font-medium text-zinc-300 hover:text-white inline-flex items-center gap-1"
              >
                All downloads <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="grid gap-px overflow-hidden rounded-2xl border border-white/[0.08] bg-white/[0.08] sm:grid-cols-2 lg:grid-cols-3">
              {platforms.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    className="group flex flex-col justify-between bg-[#08080B] p-6 transition hover:bg-[#0E0E12]"
                  >
                    <div className="flex items-center justify-between">
                      <Icon className="h-5 w-5 text-zinc-400 group-hover:text-white transition" />
                      <ArrowUpRight className="h-4 w-4 text-zinc-600 group-hover:text-zinc-300 transition" />
                    </div>
                    <div className="mt-8">
                      <h3 className="text-[15px] font-semibold text-white">{item.name}</h3>
                      <p className="mt-1 text-[12px] text-zinc-500">{item.subtitle}</p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </section>

        {/* Principles */}
        <section className="border-t border-white/[0.07]">
          <div className="mx-auto max-w-5xl px-5 py-20 sm:px-6">
            <div className="grid gap-10 md:grid-cols-3">
              {principles.map((p) => (
                <div key={p.label}>
                  <div className="font-mono text-[11px] text-zinc-500 mb-3">{p.label}</div>
                  <h3 className="text-[15px] font-semibold text-white">{p.title}</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-zinc-400">{p.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.07] py-8">
        <div className="mx-auto flex max-w-5xl flex-col sm:flex-row items-center justify-between gap-4 px-5 sm:px-6 text-[12px] text-zinc-500">
          <Logo size={20} />
          <p className="text-center sm:text-right">
            Smart KS is a standalone media player and does not provide or host TV channels.
          </p>
        </div>
      </footer>
    </div>
  );
}
