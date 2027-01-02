"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleDashed, Database, TriangleAlert } from "lucide-react";
import { safeJson } from "@/lib/safe-json";
import { startPoll } from "@/lib/client-guard";
import { AgsLoaderInline } from "@/components/ui/ags-loader";
import { cn } from "@/lib/utils";

type TableStatus = {
  name: string;
  exists: boolean | null;
  count: number | null;
  tursoCount: number | null;
  status: "ok" | "missing" | "empty" | "needs_sync" | "unreachable";
};

type Report = {
  ok?: boolean;
  degraded?: boolean;
  dialect?: string;
  tables?: TableStatus[];
  issues?: string[];
  supabaseRest?: { configured: boolean; users: boolean; settings: boolean; detail?: string };
  checkedAt?: string;
};

const STYLE: Record<TableStatus["status"], string> = {
  ok: "bg-emerald-50 text-emerald-700 border-emerald-200",
  needs_sync: "bg-amber-50 text-amber-800 border-amber-200",
  empty: "bg-slate-50 text-slate-600 border-slate-200",
  missing: "bg-rose-50 text-rose-700 border-rose-200",
  unreachable: "bg-slate-50 text-slate-400 border-dashed",
};

const LABEL: Record<TableStatus["status"], string> = {
  ok: "live",
  needs_sync: "turso ahead — sync",
  empty: "empty",
  missing: "missing",
  unreachable: "unreachable",
};

/**
 * Per-table DB status badges for Admin Control Panel → DATABASE & ENV.
 *
 * Replaces the previous behaviour where one bad schema query surfaced as a "Failed query"
 * popup / a broken dashboard. The report is fetched NON-BLOCKING on load and re-checked on a
 * slow schedule through startPoll (single flight, paused when the tab is hidden, silent when
 * the auth circuit is open, suspended after repeated failures). Every failure mode renders a
 * grey badge instead of an error: the panel itself is never gated on this call.
 */
export function DbStatusBadges() {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/db-health", { cache: "no-store" });
    if (!res.ok) return;
    const json = (await safeJson(res)) as Report;
    if (json?.tables) setReport(json);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load().catch(() => setLoading(false));
    return startPoll(load, { everyMs: 60_000, immediate: false, label: "db-health" });
  }, [load]);

  if (loading) return <AgsLoaderInline label="Checking databases" />;
  if (!report?.tables?.length) {
    return (
      <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <CircleDashed className="h-3.5 w-3.5" /> No database reachable from this host — showing cached values only.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {report.tables.map((t) => (
          <span
            key={t.name}
            title={
              t.exists === false
                ? "Not present in the active database (it may live in Turso only)"
                : `${t.count ?? "?"} rows in Supabase · ${t.tursoCount ?? "?"} in Turso`
            }
            className={cn(
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold",
              STYLE[t.status] ?? STYLE.unreachable,
            )}
          >
            <Database className="h-3 w-3" />
            {t.name}
            <span className="font-mono opacity-70">{t.count ?? "—"}</span>
            <span className="opacity-80">· {LABEL[t.status] ?? t.status}</span>
          </span>
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground">
        dialect {report.dialect ?? "unknown"} · supabase-rest{" "}
        {report.supabaseRest?.configured ? (report.supabaseRest.users ? "ready" : "grants needed") : "not configured"}
        {report.degraded ? " · Postgres worker unreachable, badges reflect REST only" : ""}
        {report.checkedAt ? " · " + new Date(report.checkedAt).toLocaleTimeString("en-GB", { hour12: false }) : ""}
      </p>
      {report.issues?.length ? (
        <p className="flex items-start gap-1.5 text-[10px] text-amber-700">
          <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="break-all">{report.issues.slice(0, 3).join(" · ")}</span>
        </p>
      ) : null}
    </div>
  );
}
