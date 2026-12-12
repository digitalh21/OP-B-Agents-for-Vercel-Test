/**
 * Request-queue themes and tab definitions shared by **Lead Submissions** and
 * **Approvals Center**.
 *
 * Dependency-free (no imports) so server components, client components and API
 * routes can all import it. Every colour below is a literal Tailwind class
 * string — the tabs, their count badges and the per-row request tags are built
 * from the same theme, which is what keeps a tab and its rows colour-matched.
 */

export type QueueKey =
  | "corrections"
  | "leadRequests"
  | "replaces"
  | "historyAccess"
  | "leadErrors"
  | "support"
  | "deals"
  | "payouts";

export type QueueTheme = {
  /** resting pill */
  tab: string;
  /** active pill ring */
  ring: string;
  /** live count badge beside the tab title */
  badge: string;
  /** request type tag rendered on every row inside the tab */
  tag: string;
  /** progress bar / accents */
  bar: string;
  /** soft chip background + text */
  soft: string;
  /** status dot */
  dot: string;
};

export const QUEUE_THEMES: Record<QueueKey, QueueTheme> = {
  /* ---------------- Lead Submissions ---------------- */
  corrections: {
    tab: "border-amber-300 bg-amber-50 text-amber-800",
    ring: "ring-2 ring-amber-500",
    badge: "bg-amber-500 text-white",
    tag: "border-amber-300 bg-amber-50 text-amber-800",
    bar: "bg-amber-500",
    soft: "bg-amber-50 text-amber-700",
    dot: "bg-amber-500",
  },
  leadRequests: {
    tab: "border-blue-300 bg-blue-50 text-blue-800",
    ring: "ring-2 ring-blue-500",
    badge: "bg-blue-500 text-white",
    tag: "border-blue-300 bg-blue-50 text-blue-800",
    bar: "bg-blue-500",
    soft: "bg-blue-50 text-blue-700",
    dot: "bg-blue-500",
  },
  replaces: {
    tab: "border-purple-300 bg-purple-50 text-purple-800",
    ring: "ring-2 ring-purple-500",
    badge: "bg-purple-500 text-white",
    tag: "border-purple-300 bg-purple-50 text-purple-800",
    bar: "bg-purple-500",
    soft: "bg-purple-50 text-purple-700",
    dot: "bg-purple-500",
  },
  historyAccess: {
    tab: "border-teal-300 bg-teal-50 text-teal-800",
    ring: "ring-2 ring-teal-500",
    badge: "bg-teal-500 text-white",
    tag: "border-teal-300 bg-teal-50 text-teal-800",
    bar: "bg-teal-500",
    soft: "bg-teal-50 text-teal-700",
    dot: "bg-teal-500",
  },
  leadErrors: {
    tab: "border-rose-300 bg-rose-50 text-rose-800",
    ring: "ring-2 ring-rose-500",
    badge: "bg-rose-500 text-white",
    tag: "border-rose-300 bg-rose-50 text-rose-800",
    bar: "bg-rose-500",
    soft: "bg-rose-50 text-rose-700",
    dot: "bg-rose-500",
  },
  support: {
    tab: "border-indigo-300 bg-indigo-50 text-indigo-800",
    ring: "ring-2 ring-indigo-500",
    badge: "bg-indigo-500 text-white",
    tag: "border-indigo-300 bg-indigo-50 text-indigo-800",
    bar: "bg-indigo-500",
    soft: "bg-indigo-50 text-indigo-700",
    dot: "bg-indigo-500",
  },
  /* ---------------- Approvals Center ---------------- */
  deals: {
    tab: "border-emerald-300 bg-emerald-50 text-emerald-800",
    ring: "ring-2 ring-emerald-500",
    badge: "bg-emerald-500 text-white",
    tag: "border-emerald-300 bg-emerald-50 text-emerald-800",
    bar: "bg-emerald-500",
    soft: "bg-emerald-50 text-emerald-700",
    dot: "bg-emerald-500",
  },
  payouts: {
    tab: "border-fuchsia-300 bg-fuchsia-50 text-fuchsia-800",
    ring: "ring-2 ring-fuchsia-500",
    badge: "bg-fuchsia-500 text-white",
    tag: "border-fuchsia-300 bg-fuchsia-50 text-fuchsia-800",
    bar: "bg-fuchsia-500",
    soft: "bg-fuchsia-50 text-fuchsia-700",
    dot: "bg-fuchsia-500",
  },
};

export type QueueTab = { key: QueueKey; label: string; /** tag shown on each row */ tagLabel: string };

/** The six tabs of Lead Submissions, in sidebar order. */
export const LEAD_SUBMISSION_TABS: QueueTab[] = [
  { key: "corrections", label: "Corrections", tagLabel: "Correction" },
  { key: "leadRequests", label: "Lead Requests", tagLabel: "Lead Request" },
  { key: "replaces", label: "Replace Leads", tagLabel: "Replace Lead" },
  { key: "historyAccess", label: "History Access", tagLabel: "History Access" },
  { key: "leadErrors", label: "Lead Error Submissions", tagLabel: "Lead Error" },
  { key: "support", label: "Support and Request", tagLabel: "Support Ticket" },
];

/** Approvals Center keeps exactly two queues. */
export const APPROVAL_TABS: QueueTab[] = [
  { key: "deals", label: "Deals", tagLabel: "Deal" },
  { key: "payouts", label: "Payouts", tagLabel: "Payout" },
];

export type QueueCount = { pending: number; total: number };

/** "0/2" while there is history to show, otherwise the bare pending number. */
export function countLabel(c?: QueueCount | null): string {
  if (!c) return "…";
  return c.total > 0 ? `${c.pending}/${c.total}` : `${c.pending}`;
}

export const ZERO_COUNT: QueueCount = { pending: 0, total: 0 };
