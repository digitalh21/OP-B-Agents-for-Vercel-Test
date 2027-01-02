"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, DatabaseZap, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * Database Schema & Table Health Checklist — lives inside Admin Control Panel →
 * Supabase & Environment Sync Status.
 *
 * Green "Synced" badges prove every Supabase table/column/trigger the app needs
 * exists (verified against information_schema + pg_trigger), and each Turso
 * table shows "Connected & Active" with its live row count. "Run Auto-Sync"
 * replays the idempotent bootstrap (CREATE/ALTER … IF NOT EXISTS only).
 */

type HealthItem = { key: string; label: string; synced: boolean; detail: string; missing: string[] };
type TursoTable = { name: string; label: string; synced: boolean; rows: number; error: string | null };
type Health = {
  checkedAt: string;
  supabase: HealthItem[];
  turso: { configured: boolean; connected: boolean; host: string | null; tables: TursoTable[]; error: string | null };
  allSynced: boolean;
};

const num = (n: number) => Number(n ?? 0).toLocaleString("en-IN");

export function SchemaHealthCard({ canEdit }: { canEdit: boolean }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/schema-health", { cache: "no-store" });
      const json = (await safeJson(res)) as Health & { error?: string };
      if (res.ok) setHealth(json);
      else toast.error(json?.error ?? "Could not read the schema health");
    } catch {
      toast.error("Could not read the schema health");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function runAutoSync() {
    setSyncing(true);
    try {
      const res = await fetch("/api/admin/sync-now", { method: "POST" });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Sync failed (${res.status})`);
      await load();
      toast.success("Auto-sync complete — schema, settings and Turso tables verified");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Auto-sync failed");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="border-t border-slate-100 px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <DatabaseZap className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Database Schema &amp; Table Health
        </p>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide",
              health?.allSynced ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700",
            )}
          >
            {loading ? "Checking…" : health?.allSynced ? "All systems synced" : "Action needed"}
          </span>
          <Button size="sm" variant="outline" disabled={loading || syncing} onClick={() => void load()} className="gap-1.5">
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Re-check
          </Button>
          <Button size="sm" disabled={!canEdit || syncing} onClick={() => void runAutoSync()} className="gap-1.5 bg-blue-700 text-white hover:bg-blue-800">
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Run Auto-Sync
          </Button>
        </div>
      </div>

      {/* ---- Supabase checklist ---- */}
      <div className="scroll-x mt-3 rounded-xl border border-slate-200">
        <table className="w-full text-left text-[11px]">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2 font-bold">Supabase module</th>
              <th className="px-3 py-2 font-bold">Checks</th>
              <th className="px-3 py-2 text-right font-bold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {(health?.supabase ?? []).map((row) => (
              <tr key={row.key}>
                <td className="px-3 py-2 font-semibold text-slate-800">{row.label}</td>
                <td className="px-3 py-2 text-slate-500">
                  {row.detail}
                  {!row.synced && row.missing.length ? (
                    <span className="mt-0.5 block text-[10px] text-rose-600">Missing: {row.missing.slice(0, 4).join(", ")}</span>
                  ) : null}
                </td>
                <td className="px-3 py-2 text-right">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase",
                      row.synced ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700",
                    )}
                  >
                    {row.synced ? <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> : <TriangleAlert className="h-3 w-3" aria-hidden="true" />}
                    {row.synced ? "Synced" : "Needs sync"}
                  </span>
                </td>
              </tr>
            ))}
            {!loading && !health ? <tr><td colSpan={3} className="px-3 py-3 text-center text-slate-500">Schema health unavailable</td></tr> : null}
          </tbody>
        </table>
      </div>

      {/* ---- Turso tables ---- */}
      <div className="scroll-x mt-3 rounded-xl border border-slate-200">
        <table className="w-full text-left text-[11px]">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2 font-bold">Turso table</th>
              <th className="px-3 py-2 text-right font-bold">Rows</th>
              <th className="px-3 py-2 text-right font-bold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {(health?.turso.tables ?? []).map((t) => (
              <tr key={t.name}>
                <td className="px-3 py-2">
                  <p className="font-semibold text-slate-800">{t.label}</p>
                  <p className="font-mono text-[10px] text-slate-500">{t.name}</p>
                  {t.error ? <p className="text-[10px] text-rose-600">{t.error}</p> : null}
                </td>
                <td className="px-3 py-2 text-right font-mono text-slate-700">{num(t.rows)}</td>
                <td className="px-3 py-2 text-right">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase",
                      t.synced ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-rose-200 bg-rose-50 text-rose-700",
                    )}
                  >
                    <span className={cn("h-1.5 w-1.5 rounded-full", t.synced ? "bg-emerald-500" : "bg-rose-500")} aria-hidden="true" />
                    {t.synced ? "Connected & Active" : "Unavailable"}
                  </span>
                </td>
              </tr>
            ))}
            {!health?.turso.configured ? (
              <tr>
                <td colSpan={3} className="px-3 py-2 text-[11px] text-amber-800">
                  Turso env vars missing — helpdesk + audit trail fall back to Supabase until <code className="font-mono">TURSO_DATABASE_URL</code> / <code className="font-mono">TURSO_AUTH_TOKEN</code> are set.
                </td>
              </tr>
            ) : null}
            {health?.turso.configured && !health.turso.connected ? (
              <tr>
                <td colSpan={3} className="px-3 py-2 text-[11px] text-rose-700">Turso unreachable: {health.turso.error ?? "unknown error"}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <p className="mt-2 text-[10px] leading-snug text-slate-500">
        Auto-Sync replays the idempotent bootstrap only — <code className="font-mono">CREATE TABLE IF NOT EXISTS</code>, <code className="font-mono">ALTER TABLE … ADD COLUMN IF NOT EXISTS</code>,
        <code className="font-mono"> CREATE OR REPLACE FUNCTION</code> and the Turso <code className="font-mono">CREATE TABLE IF NOT EXISTS</code> set. No destructive statement ever runs.
      </p>
    </div>
  );
}
