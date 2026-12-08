import Link from "next/link";
import { Navbar } from "@/components/Navbar";
import { Smartphone, Tv, MonitorPlay, Globe, Terminal, HardDrive } from "lucide-react";

export default function DownloadsPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <Navbar />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-12 sm:px-6">
        <div className="mb-10">
          <h1 className="text-3xl font-extrabold text-white sm:text-4xl">
            Smart KS — 24/7 Downloads & Setup
          </h1>
          <p className="mt-2 text-sm sm:text-base text-zinc-400">
            Install Smart KS on any Smart TV, Android Box, Firestick, or use the instant Web TV
            Player.
          </p>
        </div>

        <div className="space-y-6">
          {/* Android TV / Box */}
          <section
            id="android"
            className="rounded-2xl border border-emerald-500/30 bg-zinc-900/60 p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-emerald-500/15 p-3 text-emerald-400">
                  <Smartphone className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white">
                    Android TV / Android Box / Amazon Fire TV
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Supports Android 7.0+ • ExoPlayer / Media3 • D-Pad Remote Ready
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300 border border-emerald-500/20">
                GitHub Releases APK Ready
              </span>
            </div>
            <ol className="mt-4 list-decimal list-inside space-y-1.5 text-sm text-zinc-300">
              <li>
                Open the <strong>Downloader</strong> app on your Android Box / Firestick (or
                enable Unknown Sources).
              </li>
              <li>
                Enter your hosted GitHub Releases APK URL (automatically built via{" "}
                <code className="text-emerald-300">.github/workflows/build-android.yml</code>).
              </li>
              <li>Install &amp; open Smart KS, then scan the QR code on screen to pair.</li>
            </ol>
          </section>

          {/* Samsung Tizen */}
          <section
            id="samsung"
            className="rounded-2xl border border-blue-500/30 bg-zinc-900/60 p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-blue-500/15 p-3 text-blue-400">
                  <Tv className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white">Samsung Smart TV (Tizen OS)</h2>
                  <p className="text-xs text-zinc-400">
                    USB Sideload (userwidget) &amp; Samsung Seller Office package
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-blue-500/15 px-3 py-1 text-xs font-semibold text-blue-300 border border-blue-500/20">
                Tizen Widget Ready
              </span>
            </div>
            <ol className="mt-4 list-decimal list-inside space-y-1.5 text-sm text-zinc-300">
              <li>
                Format a USB flash drive to <strong>FAT32</strong>.
              </li>
              <li>
                Extract the <code className="text-blue-300">userwidget</code> folder from{" "}
                <code className="text-blue-300">platforms/samsung-tizen/</code> to the root of the
                USB drive.
              </li>
              <li>
                Plug the USB into your Samsung TV — Smart KS will install automatically under{" "}
                <strong>My Apps</strong>.
              </li>
            </ol>
          </section>

          {/* LG webOS */}
          <section
            id="lg"
            className="rounded-2xl border border-rose-500/30 bg-zinc-900/60 p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-rose-500/15 p-3 text-rose-400">
                  <MonitorPlay className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white">LG Smart TV (webOS)</h2>
                  <p className="text-xs text-zinc-400">
                    LG Content Store &amp; Developer Mode (.ipk)
                  </p>
                </div>
              </div>
              <span className="rounded-full bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-300 border border-rose-500/20">
                webOS Package Ready
              </span>
            </div>
            <p className="mt-4 text-sm text-zinc-300">
              Package located in <code className="text-rose-300">platforms/lg-webos/</code>. Install
              via LG webOS CLI (<code className="text-rose-300">ares-package</code> &amp;{" "}
              <code className="text-rose-300">ares-install</code>) or submit directly to the LG
              Seller Lounge.
            </p>
          </section>

          {/* Web Player */}
          <section className="rounded-2xl border border-indigo-500/30 bg-zinc-900/60 p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-indigo-500/15 p-3 text-indigo-400">
                  <Globe className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="text-xl font-bold text-white">
                    Instant Web TV Player (Any Browser / Any TV)
                  </h2>
                  <p className="text-xs text-zinc-400">
                    Works on Hisense, Philips, Sony, PC, Mac, iPad — Zero Installation
                  </p>
                </div>
              </div>
              <Link
                href="/tv"
                className="rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400 transition"
              >
                Open Web TV Player
              </Link>
            </div>
          </section>

          <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 text-xs text-zinc-400 flex items-center gap-3">
            <Terminal className="h-4 w-4 text-zinc-500 shrink-0" />
            <span>
              All platform wrappers (<code className="text-zinc-300">platforms/android-tv</code>,{" "}
              <code className="text-zinc-300">platforms/samsung-tizen</code>,{" "}
              <code className="text-zinc-300">platforms/lg-webos</code>) are included in this
              repository and point to your 24/7 hosted Smart KS URL.
            </span>
            <HardDrive className="h-4 w-4 text-zinc-500 shrink-0 hidden sm:block" />
          </div>
        </div>
      </main>
    </div>
  );
}
