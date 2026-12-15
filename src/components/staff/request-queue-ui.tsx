"use client";

import {
  ArrowLeftRight,
  BadgeCheck,
  FilePen,
  FilePlus,
  HandCoins,
  Headset,
  History,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { NativeSelect } from "@/components/ui/field";

/** Leading icon per queue tab — matches the reference pill-tab design. */
const TAB_ICONS: Partial<Record<QueueKey, LucideIcon>> = {
  corrections: FilePen,
  leadRequests: FilePlus,
  replaces: ArrowLeftRight,
  historyAccess: History,
  leadErrors: TriangleAlert,
  support: Headset,
  deals: BadgeCheck,
  payouts: HandCoins,
};
import { QUEUE_THEMES, countLabel, type QueueCount, type QueueKey, type QueueTab } from "@/lib/request-queues";

/**
 * Shared building blocks for the colour-coded request queues used by
 * **Lead Submissions** (6 tabs) and **Approvals Center** (2 tabs).
 *
 * The tab pill, its live count badge and the per-row request tag are all built
 * from the same `QUEUE_THEMES` entry, so a queue and its rows are always the
 * same colour.
 */

export const STATUS_OPTIONS = [
  { value: "PENDING", label: "Pending" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
] as const;

export type StatusSummary = { pending: number; approved: number; rejected: number; completed: number; total: number };

/** Small semantic dot inside the tab-coloured status tag. */
const STATUS_DOT: Record<string, string> = {
  PENDING: "bg-amber-500",
  OPEN: "bg-amber-500",
  IN_PROGRESS: "bg-blue-500",
  WAITING_AGENT: "bg-indigo-500",
  APPROVED: "bg-emerald-500",
  RESOLVED: "bg-emerald-500",
  REJECTED: "bg-rose-500",
};

/** Sleek rounded pill tabs, each with its own colour theme and live count badge. */
export function QueueTabs({
  tabs,
  active,
  onChange,
  counts,
  layout = "auto",
  alwaysShowBadge = false,
}: {
  tabs: QueueTab[];
  active: QueueKey;
  onChange: (key: QueueKey) => void;
  counts: Partial<Record<QueueKey, QueueCount>>;
  /** "equal" = six equal-width pills filling the row (Lead Submissions reference design). */
  layout?: "auto" | "equal";
  /** Approvals Center reference: badges stay visible even at 0 pending. */
  alwaysShowBadge?: boolean;
}) {
  const equal = layout === "equal";
  return (
    <div
      role="tablist"
      aria-label="Request queues"
      className="flex gap-3 overflow-x-auto no-scrollbar pb-1"
    >
      {tabs.map((t) => {
        const theme = QUEUE_THEMES[t.key];
        const isActive = active === t.key;
        const TabIcon = TAB_ICONS[t.key];
        return (
          <button
            key={t.key}
            role="tab"
            type="button"
            aria-selected={isActive}
            onClick={() => onChange(t.key)}
            className={cn(
              "inline-flex shrink-0 items-center justify-center gap-2.5 rounded-full border font-semibold shadow-sm transition",
              equal ? "min-w-[168px] flex-1 px-4 py-3.5 text-[15px]" : "px-5 py-3 text-sm",
              theme.tab,
              isActive ? cn(theme.ring, "shadow-md") : "hover:brightness-95",
            )}
          >
            {TabIcon ? <TabIcon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" /> : null}
            <span>{t.label}</span>
            {alwaysShowBadge || (counts[t.key]?.pending ?? 0) > 0 ? (
              <span
                className={cn("inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-extrabold tabular-nums", theme.badge)}
                title={`${counts[t.key]?.pending ?? 0} pending of ${counts[t.key]?.total ?? 0}`}
                aria-label={`${counts[t.key]?.pending ?? 0} pending`}
              >
                {(counts[t.key]?.pending ?? 0) > 99 ? "99+" : (counts[t.key]?.pending ?? 0)}
              </span>
            ) : (
              <span className="sr-only">{countLabel(counts[t.key])} — no pending requests</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Request-type tag rendered on every row, in the parent tab's colour. */
export function QueueTypeTag({ queue, label }: { queue: QueueKey; label: string }) {
  const theme = QUEUE_THEMES[queue];
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide", theme.tag)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", theme.dot)} aria-hidden="true" />
      {label}
    </span>
  );
}

/** Status tag in the parent tab's colour (the dot keeps the pending/approved/rejected cue). */
export function StatusTag({ status, queue }: { status: string; queue: QueueKey }) {
  const theme = QUEUE_THEMES[queue];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide", theme.tag)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", STATUS_DOT[status] ?? theme.dot)} aria-hidden="true" />
      {status.replace(/_/g, " ")}
    </span>
  );
}

/**
 * Admin & Management status dropdown — moves an item between
 * Pending / Approved / Rejected in real time (the server applies side effects
 * and reversals). Rendered on every item, decided ones included.
 */
export function StatusControl({
  status,
  queue,
  busy,
  onChange,
}: {
  status: string;
  queue: QueueKey;
  busy?: boolean;
  onChange: (next: string) => void;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <StatusTag status={status} queue={queue} />
      <NativeSelect
        value={status}
        disabled={busy}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 w-auto py-0 text-xs font-semibold"
        aria-label="Change status"
        title="Change status (Admin & Management)"
      >
        {STATUS_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect>
    </span>
  );
}

/** Per-tab header: completed/total progress + pending/approved/rejected counters. */
export function QueueSummaryBar({ queue, s }: { queue: QueueKey; s?: StatusSummary }) {
  if (!s) return null;
  const theme = QUEUE_THEMES[queue];
  const pct = s.total ? Math.round((s.completed / s.total) * 100) : 0;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border bg-white px-3 py-2">
      <span className="text-xs font-extrabold">
        Completed{" "}
        <span className={cn("rounded-full px-1.5 py-0.5", theme.soft)}>
          {s.completed} / {s.total}
        </span>
      </span>
      <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-100">
        <div className={cn("h-full transition-all", theme.bar)} style={{ width: `${pct}%` }} />
      </div>
      <span className="ml-auto flex flex-wrap gap-1.5 text-[10px] font-bold">
        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700">● Pending {s.pending}</span>
        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">● Approved {s.approved}</span>
        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700">● Rejected {s.rejected}</span>
      </span>
    </div>
  );
}

/** Module header: completed vs total across every queue in the module. */
export function QueueProgressHeader({
  title,
  pending,
  completed,
  total,
  accent = "bg-emerald-500",
  pill = false,
}: {
  title: string;
  pending: number;
  completed: number;
  total: number;
  accent?: string;
  /** Fully-rounded reference pill (Lead Submissions header). */
  pill?: boolean;
}) {
  const pct = total ? Math.round((completed / total) * 100) : 0;
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 border bg-white shadow-sm",
        pill ? "rounded-full px-4 py-3 sm:px-5" : "rounded-xl px-3 py-2.5",
      )}
    >
      <p className={cn("tracking-tight", pill ? "text-[15px] font-extrabold" : "text-sm font-extrabold")}>
        {title}{" "}
        <span className="text-slate-900">{completed}</span>{" "}
        <span className="font-semibold text-slate-400">/</span>{" "}
        <span className="font-semibold text-slate-500">{total}</span>{" "}
        <span className="font-semibold text-muted-foreground">completed</span>
      </p>
      <div className={cn("min-w-24 flex-1 overflow-hidden rounded-full bg-slate-100", pill ? "h-2.5" : "h-2")}>
        <div className={cn("h-full rounded-full transition-all", accent)} style={{ width: `${pct}%` }} />
      </div>
      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700">{pct}% done</span>
      <span className="text-[11px] text-muted-foreground">{pending} still pending</span>
    </div>
  );
}
