"use client";

/**
 * AgsLoader — the brand loading state for Auto Growth Systems.
 *
 * Replaces blank screens and generic spinners at app startup, route transitions and
 * long-running sync actions. Three layers, all pure CSS/SVG (no dependency, no JS animation
 * loop, ~2 KB):
 *
 *   1. a conic **glow ring** that sweeps the brand blue→indigo gradient,
 *   2. a **kinetic letter reveal** — A · G · S lift and settle on a staggered cadence,
 *   3. a **shimmer bar** that reads as progress while work is genuinely in flight.
 *
 * Honours prefers-reduced-motion (static badge, no animation) via the CSS in globals.css, so
 * it stays comfortable for users who turn animations off.
 */
import { cn } from "@/lib/utils";

export type AgsLoaderSize = "xs" | "sm" | "md" | "lg";

const SIZE: Record<AgsLoaderSize, { box: number; font: number; ring: number; stroke: number }> = {
  xs: { box: 34, font: 11, ring: 34, stroke: 2 },
  sm: { box: 52, font: 16, ring: 52, stroke: 2.5 },
  md: { box: 84, font: 26, ring: 84, stroke: 3 },
  lg: { box: 124, font: 38, ring: 124, stroke: 4 },
};

export function AgsLoader({
  size = "md",
  label,
  hint,
  className,
  showBar = true,
}: {
  size?: AgsLoaderSize;
  label?: string;
  hint?: string;
  className?: string;
  showBar?: boolean;
}) {
  const s = SIZE[size];
  const r = (s.ring - s.stroke) / 2;
  const circumference = 2 * Math.PI * r;

  return (
    <div
      className={cn("ags-loader flex flex-col items-center justify-center gap-3", className)}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="relative" style={{ width: s.ring, height: s.ring }}>
        {/* soft radial glow behind the badge */}
        <span className="ags-loader-glow absolute inset-0 rounded-full" aria-hidden />

        {/* sweeping gradient ring */}
        <svg width={s.ring} height={s.ring} viewBox={`0 0 ${s.ring} ${s.ring}`} className="relative" aria-hidden>
          <defs>
            <linearGradient id={`ags-ring-${size}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#60a5fa" />
              <stop offset="45%" stopColor="#1d4ed8" />
              <stop offset="100%" stopColor="#4338ca" />
            </linearGradient>
          </defs>
          <circle cx={s.ring / 2} cy={s.ring / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth={s.stroke} opacity={0.5} />
          <circle
            cx={s.ring / 2}
            cy={s.ring / 2}
            r={r}
            fill="none"
            stroke={`url(#ags-ring-${size})`}
            strokeWidth={s.stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * 0.72}
            className="ags-loader-ring"
            style={{ transformOrigin: "50% 50%" }}
          />
        </svg>

        {/* kinetic AGS mark */}
        <span
          className="absolute inset-0 flex items-center justify-center font-black tracking-tight text-blue-700"
          style={{ fontSize: s.font, letterSpacing: s.font > 20 ? "0.06em" : "0.08em" }}
        >
          {"AGS".split("").map((ch, i) => (
            <span key={ch + i} className="ags-loader-letter" style={{ animationDelay: `${i * 140}ms` }}>
              {ch}
            </span>
          ))}
        </span>
      </div>

      {label ? <span className="text-[12px] font-extrabold text-slate-700">{label}</span> : null}
      {hint ? <span className="max-w-[16rem] text-center text-[11px] leading-snug text-slate-400">{hint}</span> : null}

      {showBar ? (
        <span className="ags-loader-bar" style={{ width: Math.max(90, s.ring * 1.8) }} aria-hidden>
          <span className="ags-loader-bar-fill" />
        </span>
      ) : null}
    </div>
  );
}

/**
 * Startup / full-screen variant used by root `loading.tsx` boundaries — centres the mark in
 * the viewport with the brand wordmark so a slow first paint never looks like a blank page.
 */
export function AgsStartup({ label = "Loading your workspace", hint }: { label?: string; hint?: string }) {
  return (
    <div className="flex min-h-[60dvh] w-full flex-col items-center justify-center gap-5 bg-slate-50 px-6">
      <AgsLoader size="lg" />
      <div className="text-center">
        <p className="text-sm font-extrabold text-slate-800">{label}</p>
        <p className="mt-1 text-[11px] text-slate-500">{hint ?? "Auto Growth Systems — Telecalling CRM & HR Suite"}</p>
      </div>
    </div>
  );
}

/** Inline row variant for buttons and card headers (never hides the label text). */
export function AgsLoaderInline({
  label,
  className,
  showBar = false,
}: {
  label?: string;
  className?: string;
  showBar?: boolean;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)} role="status" aria-live="polite">
      <AgsLoader size="xs" showBar={showBar} />
      {label ? <span className="text-[11px] font-bold text-slate-600">{label}</span> : null}
    </span>
  );
}

export default AgsLoader;
