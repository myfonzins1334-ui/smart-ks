import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: "#050507",
  colorScheme: "dark",
};

export const metadata: Metadata = {
  title: "Smart KS — Minimal Media Player",
  description:
    "A minimal, free IPTV media player for Smart TVs, macOS, Windows, Android Box, and web browsers. Paired by MAC address.",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Smart KS",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased dark`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `if(location.hostname==="smart-ks-b7us.vercel.app"){location.replace("https://smart-ks.vercel.app"+location.pathname+location.search+location.hash);}`,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col bg-[#050507] text-zinc-100 selection:bg-white/15 selection:text-white">
        {children}
      </body>
    </html>
  );
}
