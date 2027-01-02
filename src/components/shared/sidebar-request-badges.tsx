"use client";

import { cn } from "@/lib/utils";
import type { RequestCounts } from "@/components/shared/request-counts";

/**
 * Per-tab colour-coded circular badges rendered directly ON the sidebar rows
 * for "Lead Submissions" and "Approvals Center".
 *
 * One badge per tab whose pending count is > 0, in that tab's own colour — no
 * generic single count, and no "0" badge (the sidebar stays clean and compact).
 * Live counts come from the single /api/request-counts aggregate used by the
 * inner tab badges, so the two levels can never disagree.
 */

type BadgeTab = { key: string; label: string; tone: string };

/** Lead Submissions — tab order, exact colours from the spec. */
const SUBMISSION_TABS: BadgeTab[] = [
  { key: "corrections", label: "Corrections", tone: "bg-amber-500" },
  { key: "leadRequests", label: "Lead Requests", tone: "bg-blue-500" },
  { key: "replaces", label: "Replace Leads", tone: "bg-purple-500" },
  { key: "historyAccess", label: "History Access", tone: "bg-teal-500" },
  { key: "leadErrors", label: "Lead Error Submissions", tone: "bg-rose-500" },
  { key: "support", label: "Support and Request", tone: "bg-indigo-500" },
];

/** Approvals Center — only the two money queues. */
const APPROVAL_TABS: BadgeTab[] = [
  { key: "deals", label: "Deals", tone: "bg-emerald-500" },
  { key: "payouts", label: "Payouts", tone: "bg-fuchsia-500" },
];

const GROUPS: Record<string, BadgeTab[]> = {
  submissions: SUBMISSION_TABS,
  approvals: APPROVAL_TABS,
};

/** pending count for one tab key inside a group */
function pendingFor(counts: RequestCounts | null, group: string, key: string): number {
  if (!counts) return 0;
  const bag = (group === "submissions" ? counts.submissions : counts.approvals) as unknown as Record<string, { pending?: number } | number>;
  const value = bag?.[key];
  if (typeof value === "number") return value;
  return Number(value?.pending ?? 0);
}

export function SidebarRequestBadges({
  group,
  counts,
  className,
}: {
  group: "submissions" | "approvals" | "notifications" | string;
  counts: RequestCounts | null;
  className?: string;
}) {
  if (group === "notifications") {
    const unread = Number((counts as any)?.notifications?.unread ?? 0);
    if (!unread) return null;
    return (
      <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap", className)}>
        <span
          title={`Notifications: ${unread} unread`}
          aria-label={`Notifications: ${unread} unread`}
          className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-blue-600 px-1.5 text-xs font-bold text-white ring-2 ring-white/70"
        >
          {unread > 99 ? "99+" : unread}
        </span>
      </span>
    );
  }

  const tabs = GROUPS[group];
  if (!tabs) return null;
  const shown = tabs
    .map((t) => ({ ...t, pending: pendingFor(counts, group, t.key) }))
    .filter((t) => t.pending > 0);
  if (shown.length === 0) return null;

  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap", className)} aria-hidden="false">
      {shown.map((t) => (
        <span
          key={t.key}
          title={`${t.label}: ${t.pending} pending`}
          aria-label={`${t.label}: ${t.pending} pending`}
          className={cn(
            // exact badge style from the spec + a hairline white ring so the
            // colour stays crisp on the active solid-blue sidebar row too
            "inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white ring-2 ring-white/70",
            t.tone,
          )}
        >
          {t.pending > 99 ? "99+" : t.pending}
        </span>
      ))}
    </span>
  );
}
