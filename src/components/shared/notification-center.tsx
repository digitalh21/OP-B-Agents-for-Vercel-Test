"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  BellRing,
  CheckCheck,
  ClipboardList,
  ExternalLink,
  Loader2,
  Megaphone,
  Settings2,
  ShieldAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/field";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn, dateTime, timeAgo } from "@/lib/utils";
import { isFeatureEnabledForRole } from "@/lib/notification-matrix";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { SecureLink } from "@/components/shared/secure-link";
import { safeJson } from "@/lib/safe-json";

type Notice = {
  id: number;
  title: string;
  body: string;
  type?: string;
  audienceRole: string;
  createdAt: string;
  readAt: string | null;
  seenAt?: string | null;
  isRead?: boolean;
  metadata?: Record<string, unknown> | null;
};

type Broadcast = {
  id: number;
  title: string;
  body: string;
  imageUrl: string | null;
  kind: string;
  requireAcknowledgment: boolean;
  createdAt: string;
  createdByName: string | null;
  acknowledgedAt: string | null;
};

type TaskItem = {
  label: string;
  count: number;
  href: string;
  tone: "warn" | "danger" | "info" | "success";
};

const KIND_META: Record<string, { label: string; icon: typeof Bell; className: string }> = {
  broadcast: { label: "Broadcast", icon: Megaphone, className: "bg-blue-50 text-blue-700 border-blue-200" },
  alert: { label: "Alert", icon: ShieldAlert, className: "bg-rose-50 text-rose-700 border-rose-200" },
  system: { label: "System", icon: Settings2, className: "bg-slate-100 text-slate-600 border-slate-200" },
  task: { label: "Task", icon: ClipboardList, className: "bg-amber-50 text-amber-700 border-amber-200" },
};

function metaFor(n: Notice) {
  const t = (n.type ?? "").toUpperCase();
  if (t === "BROADCAST" || /broadcast|announce|popup/i.test(n.title)) return KIND_META.broadcast;
  if (t === "ALERT" || /error|alert|reject/i.test(n.title)) return KIND_META.alert;
  if (t === "TASK" || /approval|ticket|lead|task/i.test(n.title)) return KIND_META.task;
  if (/system|cron|cleanup|schema|sync/i.test(n.title)) return KIND_META.system;
  return KIND_META.system;
}

/**
 * Notification Center.
 * Opens as a full popup from the bell icon. Each notification opens a detail
 * popup and is marked Seen automatically. No "mark all" action.
 */
/** The active session role is mirrored on <html data-role="…"> by the app shell. */
function currentRole(): string {
  if (typeof document === "undefined") return "AGENT";
  return document.documentElement.dataset.role || "AGENT";
}

export function NotificationCenter({ isStaff, onChanged }: { isStaff: boolean; onChanged?: () => void }) {
  const { flags } = useFeatureFlags();
  // Admin matrix ceiling (client side): the header bell + badge counter can be
  // switched off per role. The server already filters /api/notifications, this
  // just avoids rendering the chrome for a channel the role may not see.
  const bellAllowed = isFeatureEnabledForRole(flags.notificationMatrix, "header_bell", currentRole());
  const badgeAllowed = isFeatureEnabledForRole(flags.notificationMatrix, "badge_counter", currentRole());
  const [open, setOpen] = useState(false);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [tab, setTab] = useState<"all" | "broadcasts" | "tasks">("all");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Notice | null>(null);
  /** Admin matrix: the bell dropdown / unread badge can be switched off per role. */
  const [bellEnabled, setBellEnabled] = useState(true);
  const [badgeEnabled, setBadgeEnabled] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [n, b] = await Promise.all([
      fetch("/api/notifications", { cache: "no-store" }).then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
      fetch("/api/broadcasts").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
    ]);
    setNotices((n?.rows as Notice[]) ?? []);
    setBellEnabled(n?.bellEnabled !== false);
    setBroadcasts(((b?.rows as Broadcast[]) ?? []).slice(0, 10));

    // task reminders come from the live queues
    const t: TaskItem[] = [];
    if (isStaff) {
      const [a, e, k] = await Promise.all([
        fetch("/api/approvals?scope=PENDING").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
        fetch("/api/lead-errors?scope=PENDING").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
        fetch("/api/support/tickets?scope=OPEN").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null),
      ]);
      const deals = Number(a?.counts?.deals ?? 0);
      const payouts = Number(a?.counts?.withdrawals ?? 0);
      if (deals + payouts) t.push({ label: `${deals} deal + ${payouts} payout approval(s) waiting`, count: deals + payouts, href: "/dashboard/approvals", tone: "warn" });
      if (Number(e?.counts?.pending ?? 0)) t.push({ label: `${e?.counts?.pending} lead error report(s) to review`, count: Number(e?.counts?.pending), href: "/lead-submissions?tab=leadErrors", tone: "danger" });
      if (Number(k?.counts?.open ?? 0)) t.push({ label: `${k?.counts?.open} open help desk ticket(s)`, count: Number(k?.counts?.open), href: "/dashboard/tickets", tone: "info" });
    } else {
      const k = await fetch("/api/support/tickets").then(async (r) => (r.ok ? await safeJson(r) : null)).catch(() => null);
      const waiting = Number(k?.counts?.waiting ?? 0);
      const mine = Number(k?.counts?.open ?? 0);
      if (waiting) t.push({ label: `${waiting} ticket(s) awaiting your reply`, count: waiting, href: "/dashboard/tickets", tone: "info" });
      if (mine) t.push({ label: `${mine} open ticket(s) on your account`, count: mine, href: "/dashboard/tickets", tone: "warn" });
    }
    setTasks(t);
    setLoading(false);
  }, [isStaff]);

  useEffect(() => {
    void load();
  }, [load]);

  const rawUnread = notices.filter((n) => !(n.isRead || n.readAt || n.seenAt)).length;
  // Badge counter can be muted independently of the dropdown.
  const unread = badgeEnabled && badgeAllowed ? rawUnread : 0;
  const pendingBroadcasts = broadcasts.filter((b) => b.requireAcknowledgment && !b.acknowledgedAt).length;

  async function markSeen(n: Notice) {
    if (n.isRead || n.readAt || n.seenAt) return;
    const now = new Date().toISOString();
    setNotices((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true, readAt: now, seenAt: now } : x)));
    setSelected((cur) => (cur && cur.id === n.id ? { ...cur, isRead: true, readAt: now, seenAt: now } : cur));
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: n.id }),
    }).catch(() => null);
    onChanged?.();
  }

  async function openNotice(n: Notice) {
    setSelected(n);
    await markSeen(n);
  }

  async function ack(b: Broadcast) {
    setBusy(true);
    const res = await fetch("/api/broadcasts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: b.id, response: "ACKNOWLEDGED" }),
    });
    if (res.ok) {
      toast.success("Acknowledged");
      await load();
      onChanged?.();
    } else toast.error("Could not acknowledge");
    setBusy(false);
  }

  // "Header Bell Dropdown" switched OFF for this role in the Admin Control
  // Panel -> Master Notifications, Popups & Banners matrix: render nothing.
  if (!bellEnabled || !bellAllowed) return null;

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="relative shrink-0"
        onClick={() => { setOpen(true); void load(); }}
        aria-label="Notification center"
      >
        {unread || pendingBroadcasts ? <BellRing className="h-5 w-5 text-blue-600" /> : <Bell className="h-5 w-5" />}
        {unread + pendingBroadcasts > 0 ? (
          <span className="absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
            {unread + pendingBroadcasts > 9 ? "9+" : unread + pendingBroadcasts}
          </span>
        ) : null}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <div className="sticky top-0 z-10 border-b bg-white/95 p-4 backdrop-blur">
            <div className="flex items-center gap-2">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
                <Bell className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">Notification Center</p>
                <p className="text-[11px] text-muted-foreground">
                  {unread} not seen{unread === 1 ? "" : ""}
                  {pendingBroadcasts ? ` · ${pendingBroadcasts} broadcast(s) need your response` : ""}
                </p>
              </div>
            </div>

            <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar">
              {([
                ["all", `Alerts (${notices.length})`],
                ["broadcasts", `Broadcasts (${broadcasts.length})`],
                ["tasks", `Tasks (${tasks.length})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={cn(
                    "whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] font-semibold transition",
                    tab === key ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="max-h-[60dvh] space-y-2 overflow-y-auto p-4">
            {loading ? (
              <p className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading…
              </p>
            ) : null}

            {(tab === "all" || tab === "tasks") && tasks.length ? (
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  <ClipboardList className="h-3 w-3" /> Task reminders
                </p>
                {tasks.map((t) => (
                  <SecureLink
                    key={t.href + t.label}
                    href={t.href}
                    className="flex min-h-[44px] items-center gap-2 rounded-xl border p-2.5 transition hover:bg-slate-50"
                    onClick={() => setOpen(false)}
                  >
                    <span
                      className={cn(
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold",
                        t.tone === "danger" && "bg-rose-50 text-rose-700",
                        t.tone === "warn" && "bg-amber-50 text-amber-700",
                        t.tone === "info" && "bg-blue-50 text-blue-700",
                        t.tone === "success" && "bg-emerald-50 text-emerald-700",
                      )}
                    >
                      {t.count}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">{t.label}</span>
                    <span className="shrink-0 text-[11px] text-blue-600">Open →</span>
                  </SecureLink>
                ))}
              </div>
            ) : null}

            {(tab === "all" || tab === "broadcasts") && broadcasts.length ? (
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  <Megaphone className="h-3 w-3" /> Broadcast messages
                </p>
                {broadcasts.map((b) => (
                  <div key={b.id} className="rounded-xl border bg-white p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-xs font-bold">
                          <span className="truncate">{b.title}</span>
                          <Badge variant={b.kind === "BANNER" ? "warn" : "default"}>{b.kind}</Badge>
                        </p>
                        <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{b.body}</p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">{timeAgo(b.createdAt)}</p>
                      </div>
                      {b.requireAcknowledgment ? (
                        b.acknowledgedAt ? (
                          <Badge variant="success">
                            <CheckCheck className="h-2.5 w-2.5" /> acknowledged
                          </Badge>
                        ) : (
                          <Button size="xs" variant="secondary" disabled={busy} onClick={() => void ack(b)}>
                            Acknowledge
                          </Button>
                        )
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            {(tab === "all" || tab === "tasks") && !loading && notices.length === 0 && tasks.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center">
                <Bell className="h-6 w-6 text-slate-300" />
                <p className="text-sm font-medium">You are all caught up</p>
                <p className="max-w-xs text-xs text-muted-foreground">Alerts, broadcasts and task reminders will appear here.</p>
              </div>
            ) : null}

            {notices.map((n) => {
              const meta = metaFor(n);
              const Icon = meta.icon;
              const seen = Boolean(n.isRead || n.readAt || n.seenAt);
              return (
                <button
                  type="button"
                  key={n.id}
                  onClick={() => void openNotice(n)}
                  className={cn(
                    "w-full rounded-xl border p-2.5 text-left transition hover:bg-slate-50",
                    seen ? "bg-white" : "border-blue-200 bg-blue-50/40",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border", meta.className)}>
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="min-w-0 flex-1 truncate text-xs font-bold">{n.title}</p>
                        {seen ? (
                          <span className="shrink-0 rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-500">Seen</span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-100 px-1.5 py-0.5 text-[9px] font-semibold text-blue-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-blue-600" /> Not seen
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{n.body}</p>
                      <p className="mt-0.5 text-[10px] text-muted-foreground">{timeAgo(n.createdAt)} · {dateTime(n.createdAt)}</p>
                    </div>
                  </div>
                </button>
              );
            })}

            {(tab === "broadcasts" && broadcasts.length === 0) ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center">
                <Megaphone className="h-6 w-6 text-slate-300" />
                <p className="text-sm font-medium">No broadcasts</p>
              </div>
            ) : null}

            {!loading && tab === "all" && notices.length === 0 && tasks.length === 0 && broadcasts.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center">
                <AlertTriangle className="h-6 w-6 text-slate-300" />
                <p className="text-sm font-medium">Nothing to show yet</p>
              </div>
            ) : null}
          </div>

          <div className="border-t bg-slate-50/80 p-3">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-50"
            >
              Check all notifications <ExternalLink className="h-4 w-4" />
            </Link>
          </div>
        </DialogContent>
      </Dialog>

      {/* ---- Notification detail popup ---- */}
      <Dialog open={Boolean(selected)} onOpenChange={(v) => !v && setSelected(null)}>
        <DialogContent className="sm:max-w-lg">
          {selected ? (() => {
            const meta = metaFor(selected);
            const Icon = meta.icon;
            const seen = Boolean(selected.isRead || selected.readAt || selected.seenAt);
            const link = typeof selected.metadata?.href === "string" ? selected.metadata.href : null;
            return (
              <div className="p-5">
                <div className="flex items-start gap-3">
                  <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border", meta.className)}>
                    <Icon className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-base font-extrabold text-slate-900">{selected.title}</p>
                      <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold", meta.className)}>{meta.label}</span>
                      {seen ? (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">Seen</span>
                      ) : (
                        <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">Not seen</span>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {dateTime(selected.createdAt)} · {timeAgo(selected.createdAt)}
                    </p>
                  </div>
                </div>

                <div className="mt-4 rounded-xl border bg-slate-50 p-4">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{selected.body}</p>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] text-muted-foreground">
                    Source: {selected.audienceRole === "ALL" ? "System / Management" : selected.audienceRole}
                  </p>
                  <div className="flex items-center gap-2">
                    {link ? (
                      <Link
                        href={link}
                        onClick={() => { setSelected(null); setOpen(false); }}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Open related <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                    <Button size="sm" variant="outline" onClick={() => setSelected(null)}>Close</Button>
                  </div>
                </div>
              </div>
            );
          })() : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
