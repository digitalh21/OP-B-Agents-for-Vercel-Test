"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  ClipboardList,
  ExternalLink,
  Loader2,
  Megaphone,
  RefreshCw,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { cn, dateTime, timeAgo } from "@/lib/utils";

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

export function NotificationsPage() {
  const [rows, setRows] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"all" | "unseen" | "seen">("all");
  const [selected, setSelected] = useState<Notice | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      const json = (await res.json()) as { rows?: Notice[] };
      if (res.ok) setRows(json.rows ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const seenOf = (n: Notice) => Boolean(n.isRead || n.readAt || n.seenAt);

  const counts = useMemo(() => {
    const unseen = rows.filter((n) => !seenOf(n)).length;
    return { all: rows.length, unseen, seen: rows.length - unseen };
  }, [rows]);

  const visible = useMemo(() => {
    if (tab === "unseen") return rows.filter((n) => !seenOf(n));
    if (tab === "seen") return rows.filter((n) => seenOf(n));
    return rows;
  }, [rows, tab]);

  async function openNotice(n: Notice) {
    setSelected(n);
    if (seenOf(n)) return;
    const now = new Date().toISOString();
    setRows((prev) => prev.map((x) => (x.id === n.id ? { ...x, isRead: true, readAt: now, seenAt: now } : x)));
    setSelected((cur) => (cur && cur.id === n.id ? { ...cur, isRead: true, readAt: now, seenAt: now } : cur));
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: n.id }),
    }).catch(() => null);
  }

  return (
    <div className="space-y-4 p-3 sm:p-4 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl">Notifications</h1>
          <p className="mt-1 text-sm text-slate-500">All your alerts, system updates, and messages in one place.</p>
        </div>
        <Button variant="outline" className="gap-2 rounded-xl" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Refresh
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Total</p>
          <p className="mt-1 text-2xl font-extrabold text-slate-900">{counts.all}</p>
        </div>
        <div className="rounded-2xl border bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Not seen</p>
          <p className="mt-1 text-2xl font-extrabold text-blue-600">{counts.unseen}</p>
        </div>
        <div className="rounded-2xl border bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Seen</p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-600">{counts.seen}</p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
          <div className="flex overflow-x-auto no-scrollbar">
            <div className="inline-flex min-w-max items-center gap-1 rounded-xl bg-slate-100 p-1">
              {([
                ["all", `All (${counts.all})`],
                ["unseen", `Not Seen (${counts.unseen})`],
                ["seen", `Seen (${counts.seen})`],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={cn(
                    "min-h-[40px] whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition",
                    tab === key ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-900",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="p-3 sm:p-4">
          {loading ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading notifications…
            </p>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed p-10 text-center">
              <Bell className="h-7 w-7 text-slate-300" />
              <p className="text-sm font-semibold">No notifications here</p>
              <p className="text-xs text-muted-foreground">
                {tab === "unseen" ? "You're all caught up." : tab === "seen" ? "No seen notifications yet." : "Nothing to show yet."}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {visible.map((n) => {
                const meta = metaFor(n);
                const Icon = meta.icon;
                const seen = seenOf(n);
                return (
                  <button
                    type="button"
                    key={n.id}
                    onClick={() => void openNotice(n)}
                    className={cn(
                      "flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition hover:bg-slate-50 sm:p-4",
                      seen ? "border-slate-200 bg-white" : "border-blue-200 bg-blue-50/40",
                    )}
                  >
                    <span className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border", meta.className)}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900">{n.title}</p>
                        <span className={cn("rounded-full border px-2 py-0.5 text-[10px] font-semibold", meta.className)}>{meta.label}</span>
                        {seen ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                            <CheckCheck className="h-3 w-3" /> Seen
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-blue-600" /> Not seen
                          </span>
                        )}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-slate-600">{n.body}</p>
                      <p className="mt-1.5 text-[11px] text-slate-500">{timeAgo(n.createdAt)} · {dateTime(n.createdAt)}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <Dialog open={Boolean(selected)} onOpenChange={(v) => !v && setSelected(null)}>
        <DialogContent className="sm:max-w-lg">
          {selected ? (() => {
            const meta = metaFor(selected);
            const Icon = meta.icon;
            const seen = seenOf(selected);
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
                        onClick={() => setSelected(null)}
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
    </div>
  );
}
