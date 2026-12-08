import React from "react";

interface LogoProps {
  size?: number;
  showWordmark?: boolean;
  className?: string;
}

export function Logo({ size = 30, showWordmark = true, className = "" }: LogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="sks-bg" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#18181D" />
            <stop offset="100%" stopColor="#09090C" />
          </linearGradient>
          <linearGradient id="sks-play" x1="220" y1="136" x2="365" y2="376" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#A1A1AA" />
          </linearGradient>
        </defs>
        <rect
          x="16"
          y="16"
          width="480"
          height="480"
          rx="116"
          fill="url(#sks-bg)"
          stroke="rgba(255,255,255,0.16)"
          strokeWidth="10"
        />
        <rect x="148" y="136" width="42" height="240" rx="12" fill="#FAFAFA" />
        <path
          d="M222 256L340 144C348.5 136 362 142 362 153.8V195.5C362 199.6 360.3 203.5 357.3 206.3L304.5 256L357.3 305.7C360.3 308.5 362 312.4 362 316.5V358.2C362 370 348.5 376 340 368L222 256Z"
          fill="url(#sks-play)"
        />
        <circle cx="348" cy="256" r="18" fill="#FAFAFA" />
      </svg>

      {showWordmark && (
        <span className="whitespace-nowrap shrink-0 text-[15px] font-semibold tracking-[-0.02em] text-zinc-100">
          Smart <span className="text-zinc-400 font-medium">KS</span>
        </span>
      )}
    </span>
  );
}
