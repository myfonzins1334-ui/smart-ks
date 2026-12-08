"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/Logo";

export function Navbar() {
  const pathname = usePathname();

  const links = [
    { href: "/", label: "Overview" },
    { href: "/mylist", label: "My List" },
    { href: "/downloads", label: "Downloads" },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#050507]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5 sm:px-6">
        <Link href="/" className="transition opacity-95 hover:opacity-100">
          <Logo size={28} />
        </Link>

        <nav className="flex items-center gap-1 sm:gap-2">
          {links.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-lg px-3 py-1.5 text-[13px] font-medium transition ${
                  active
                    ? "bg-white/[0.08] text-white"
                    : "text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}

          <Link
            href="/tv"
            className="ml-2 inline-flex items-center rounded-lg bg-white px-3.5 py-1.5 text-[13px] font-medium text-black transition hover:bg-zinc-200"
          >
            Open Player
          </Link>
        </nav>
      </div>
    </header>
  );
}
