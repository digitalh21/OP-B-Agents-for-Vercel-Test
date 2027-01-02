"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { SafeImage } from "@/components/shared/safe-image";
import { cn } from "@/lib/utils";
import type { DigitalIdTheme } from "@/lib/ui-config";

export type DigitalIdCardData = {
  id?: string;
  userId: string;
  name: string;
  role: string;
  /** Masked (or hidden → undefined) per Admin Digital ID config. */
  email?: string | null;
  phone?: string | null;
  avatarUrl?: string | null;
  perDayLimit?: number | string | null;
  since?: string | null;
  status?: string;
  verified?: boolean;
  verifiedAt?: string;
  department?: string | null;
  showQr?: boolean;
};

/** Per-theme palette for the card. */
const CARD_THEMES: Record<
  DigitalIdTheme,
  { shell: string; header: string; headerText: string; label: string; value: string; strip: string; footer: string }
> = {
  royal_indigo: {
    shell: "border-blue-700 bg-white",
    header: "bg-blue-700 text-white",
    headerText: "text-blue-100",
    label: "text-slate-500",
    value: "text-slate-900",
    strip: "bg-slate-50 border-slate-200",
    footer: "bg-blue-50 text-blue-800",
  },
  executive_dark: {
    shell: "border-slate-800 bg-slate-950",
    header: "bg-slate-900 text-slate-50",
    headerText: "text-slate-400",
    label: "text-slate-400",
    value: "text-slate-100",
    strip: "bg-slate-900 border-slate-800",
    footer: "bg-slate-900 text-slate-300",
  },
  clean_slate: {
    shell: "border-slate-300 bg-white",
    header: "bg-slate-100 text-slate-800",
    headerText: "text-slate-500",
    label: "text-slate-500",
    value: "text-slate-900",
    strip: "bg-slate-50 border-slate-200",
    footer: "bg-slate-100 text-slate-600",
  },
  emerald_pro: {
    shell: "border-emerald-700 bg-white",
    header: "bg-emerald-700 text-white",
    headerText: "text-emerald-100",
    label: "text-emerald-800/70",
    value: "text-emerald-950",
    strip: "bg-emerald-50 border-emerald-200",
    footer: "bg-emerald-50 text-emerald-800",
  },
};

/**
 * The official Auto Growth Systems Digital ID Card with a LIVE QR code.
 *
 * The QR is produced by the pure-JS `qrcode` package as inline SVG (no canvas,
 * no native module) so it renders on the Edge runtime and in every browser.
 * Which fields appear — and whether a value is masked — is decided SERVER-SIDE
 * by the Admin Digital ID config; a `undefined` value simply hides the row.
 */
export function DigitalIdCard({
  card,
  verifyUrl,
  masked = false,
  theme = "royal_indigo",
}: {
  card: DigitalIdCardData;
  verifyUrl: string;
  /** true on the public verification page (values are already masked server-side) */
  masked?: boolean;
  theme?: DigitalIdTheme;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);
  const t = CARD_THEMES[theme] ?? CARD_THEMES.royal_indigo;
  const showQr = card.showQr !== false;

  useEffect(() => {
    let alive = true;
    setQr(null);
    setQrFailed(false);
    if (!showQr) return;
    void (async () => {
      try {
        const QR = await import("qrcode");
        const svg = await QR.toString(verifyUrl, {
          type: "svg",
          errorCorrectionLevel: "M",
          margin: 1,
          width: 132,
          color: { dark: theme === "executive_dark" ? "#e2e8f0" : "#1e3a8a", light: "#ffffff" },
        });
        if (alive) setQr(svg);
      } catch {
        if (alive) setQrFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [verifyUrl, theme, showQr]);

  const since = card.since ? String(card.since).slice(0, 10) : undefined;
  const rows: Array<[string, string | undefined]> = [
    ["User ID", card.userId || undefined],
    ["Department", card.department || undefined],
    ["Email", card.email ?? undefined],
    ["Phone", card.phone ?? undefined],
    ["Per Day Limit", card.perDayLimit === null || card.perDayLimit === undefined ? undefined : String(card.perDayLimit)],
    ["Since", since],
  ].filter(([, v]) => v !== undefined) as Array<[string, string]>;

  return (
    <div className="mx-auto w-full max-w-sm">
      <div className={cn("overflow-hidden rounded-2xl border-4 shadow-lg", t.shell)}>
        {/* header */}
        <div className={cn("flex items-center gap-2 px-3 py-2", t.header)}>
          <span className="text-lg" aria-hidden>
            📞
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-bold leading-none">Auto Growth Systems</p>
            <p className={cn("text-[9px]", t.headerText)}>Telecalling &amp; HR Suite</p>
          </div>
          {card.role ? (
            <span className="shrink-0 rounded bg-black/15 px-1.5 py-0.5 text-[9px] font-bold">{card.role}</span>
          ) : null}
        </div>

        {/* body: photo + details */}
        <div className="flex gap-3 p-3">
          {card.avatarUrl ? (
            <SafeImage src={card.avatarUrl} alt={`${card.name} photo`} className="h-24 w-20 shrink-0 rounded-lg border object-cover" />
          ) : card.avatarUrl === "" || card.avatarUrl === null ? null : null}
          <div className="min-w-0 flex-1 space-y-1 text-[11px]">
            <p className={cn("truncate text-sm font-bold leading-tight", t.value)}>{card.name}</p>
            {rows.map(([label, value]) => (
              <p key={label} className={cn("flex items-center justify-between gap-2 border-b border-dashed pb-0.5", t.strip.includes("slate-9") ? "border-slate-700" : "border-slate-200")}>
                <span className={cn("shrink-0 text-[9px] uppercase tracking-wide", t.label)}>{label}</span>
                <span className={cn("truncate font-semibold", t.value)}>{value}</span>
              </p>
            ))}
          </div>
        </div>

        {/* QR + verification strip */}
        {showQr ? (
          <div className={cn("flex items-center gap-3 border-t p-3", t.strip)}>
            <div className="flex h-[104px] w-[104px] shrink-0 items-center justify-center rounded-lg border bg-white p-1">
              {qr ? (
                <div className="h-full w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qr }} />
              ) : qrFailed ? (
                <span className="px-1 text-center text-[9px] leading-tight text-slate-500">QR unavailable</span>
              ) : (
                <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <p className={cn("text-[10px] font-bold uppercase tracking-wide", t.label)}>Scan to verify</p>
              <p className={cn("mt-0.5 break-all text-[10px] leading-snug", t.label)}>{verifyUrl}</p>
              <p className="mt-1 inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold text-emerald-700">
                {card.verified ? "ID verified" : "Pending verification"}
                {card.status && card.status !== "ACTIVE" ? " · INACTIVE" : ""}
              </p>
            </div>
          </div>
        ) : null}

        {/* footer */}
        <div className={cn("border-t px-3 py-1.5 text-center text-[8px]", t.footer)}>
          {masked
            ? "Public verification view · personal details are masked"
            : "Official caller ID · verify at /verify-id"}
        </div>
      </div>
    </div>
  );
}
