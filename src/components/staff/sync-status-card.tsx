"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TursoMigrationCard } from "@/components/staff/turso-migration-card";
import { SchemaHealthCard } from "@/components/staff/schema-health-card";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * "Supabase & Environment Sync Status" — the first card in the Admin Control Panel.
 *
 * Header row with the live-sync label + a blue Sync Now action, a full-width
 * "Last Sync with Supabase & Environments" bar, then four centered tiles
 * (Supabase DB · Auth · Edge Env Variables · Backblaze B2) with soft CONNECTED
 * pills, and a footer note. Sync Now POSTs /api/admin/sync-now, which
 * re-validates every environment variable, runs the idempotent schema/table
 * sync against live Supabase, probes the database, the Auth gateway and
 * Backblaze B2, then stamps system_settings.last_synced_at and persists a slim,
 * secret-free copy of the result (system_settings.last_sync_result) so the
 * tiles paint from the last probe on the next page load.
 */

type VarState = "ok" | "invalid" | "missing";
type VarReport = { key: string; state: VarState | string; note: string | null };

/** Same secret-free payload the POST returns, reused for the persisted GET. */
export type SyncResult = {
  syncedAt: string;
  durationMs: number;
  schemaSync: { ok: boolean; ms: number; error: string | null };
  supabase: {
    db: { ok: boolean; ms: number | null; host: string | null; server: string | null; tables: number; poolMax: number; error: string | null };
    auth: { ok: boolean; ms: number | null; status: number | null; projectUrl: string | null; ref: string | null; error: string | null };
  };
  env: { ok: boolean; runtime: string; problems: string[]; databaseHost: string | null; vars?: VarReport[] };
  b2: { ok: boolean; ms: number | null; bucket: string | null; region: string; error: string | null };
  problems: string[];
  healthy: boolean;
};

/** 02 Dec 2026, 07:18 pm IST */
export function formatIst(iso: string | null | undefined): string {
  if (!iso) return "Never synced";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never synced";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
      timeZoneName: "short",
    })
      .format(d)
      .replace(/\bIST\b/, "IST");
  } catch {
    return d.toISOString();
  }
}

/* ------------------------------------------------------------------ */
/* Tiles                                                               */
/* ------------------------------------------------------------------ */

type Tone = "ok" | "bad" | "idle";

const pill: Record<Tone, string> = {
  ok: "border-emerald-200 bg-emerald-50 text-emerald-700",
  bad: "border-rose-200 bg-rose-50 text-rose-700",
  idle: "border-slate-200 bg-slate-100 text-slate-500",
};

const pillLabel: Record<Tone, string> = {
  ok: "CONNECTED",
  bad: "FAILED",
  idle: "NOT PROBED",
};

function StatusTile({ label, tone, detail, title }: { label: string; tone: Tone; detail: string; title?: string }) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white px-3 py-4 text-center shadow-sm">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{label}</p>
      <span className={cn("mt-2 inline-flex items-center rounded-full border px-4 py-1 text-[10px] font-bold uppercase tracking-wide", pill[tone])}>
        {pillLabel[tone]}
      </span>
      <p className="mt-2 max-w-full truncate font-mono text-[10px] text-slate-600" title={title ?? detail}>
        {detail}
      </p>
    </div>
  );
}

/** "puagchegmnzanvbzfzxr.supabase.co" from a full https project URL. */
function hostOfUrl(url: string | null | undefined): string {
  if (!url) return "—";
  try {
    return new URL(url).hostname;
  } catch {
    return url.replace(/^https?:\/\//, "").split("/")[0] || url;
  }
}

export function SyncStatusCard({ canEdit }: { canEdit: boolean }) {
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [result, setResult] = useState<SyncResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadStamp = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/sync-now", { cache: "no-store" });
      const json = (await safeJson(res)) as { lastSyncedAt?: string | null; lastSync?: SyncResult | null };
      if (res.ok) {
        setLastSyncedAt(json.lastSyncedAt ?? null);
        if (json.lastSync && typeof json.lastSync === "object") setResult(json.lastSync);
      }
    } catch {
      /* the card simply shows "Never synced" */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStamp();
  }, [loadStamp]);

  async function syncNow() {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/sync-now", { method: "POST" });
      const json = (await safeJson(res)) as SyncResult & { error?: string; ok?: boolean };
      // A timed-out proxy answers 200 with ok:false — treat it as a failure with
      // a readable message rather than half-rendering an empty result.
      if (!res.ok || json.ok === false) throw new Error(json?.error ?? `Sync failed (${res.status})`);
      if (!json.syncedAt) throw new Error(json?.error ?? "Sync returned no result — try again");
      setLastSyncedAt(json.syncedAt);
      // "Already synced recently" fast path: the Node handler returns a slim
      // payload, so keep the detailed result we already show and just stamp it.
      if ((json as { skipped?: boolean }).skipped) {
        toast.info("Already synced a few seconds ago — nothing to re-run");
        return;
      }
      setResult(json);
      const problems = Array.isArray(json.problems) ? json.problems : [];
      if (json.healthy) {
        toast.success(`Synced with live Supabase in ${(json.durationMs / 1000).toFixed(1)}s — everything healthy`);
      } else {
        toast.warning(`Sync completed in ${(json.durationMs / 1000).toFixed(1)}s with ${problems.length} issue(s)`, {
          description: problems.slice(0, 3).join(" · "),
          duration: 9000,
        });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Sync failed");
    } finally {
      setBusy(false);
    }
  }

  const db = result?.supabase.db;
  const auth = result?.supabase.auth;
  const b2 = result?.b2;
  const env = result?.env;
  const vars = env?.vars ?? null;
  const setCount = vars ? vars.filter((v) => v.state !== "missing").length : null;

  return (
    <section aria-labelledby="sync-status-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      {/* ---- header row: label + Sync Now ---- */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5">
        <p id="sync-status-heading" className="flex min-w-0 items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Supabase &amp; Environment Sync Status
        </p>
        <Button size="sm" disabled={busy || !canEdit} onClick={() => void syncNow()} className="gap-1.5 bg-blue-700 text-white shadow-sm hover:bg-blue-800">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Sync Now
        </Button>
      </div>

      {/* ---- last sync bar ---- */}
      <div className="px-4 pt-3 sm:px-5">
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-[11px] text-slate-600">
          Last Sync with Supabase &amp; Environments:{" "}
          <strong className="font-bold text-slate-900">{loading ? "…" : formatIst(lastSyncedAt)}</strong>
        </div>
      </div>

      {/* ---- status tiles ---- */}
      <div className="grid gap-2 px-4 pt-3 sm:grid-cols-2 sm:px-5 lg:grid-cols-4">
        <StatusTile
          label="Supabase DB"
          tone={db ? (db.ok ? "ok" : "bad") : "idle"}
          detail={db ? `${db.host ?? "unknown host"} · ${db.ms ?? "—"}ms` : "press Sync Now to probe"}
          title={db ? `${db.host ?? ""} · ${db.server ?? ""} · ${db.tables} tables · pool ${db.poolMax}` : undefined}
        />
        <StatusTile
          label="Auth"
          tone={auth ? (auth.ok ? "ok" : "bad") : "idle"}
          detail={auth ? hostOfUrl(auth.projectUrl) : "press Sync Now to probe"}
          title={auth?.projectUrl ?? undefined}
        />
        <StatusTile
          label="Edge Env Variables"
          tone={env ? (env.ok ? "ok" : "bad") : "idle"}
          detail={vars && setCount !== null ? `${setCount}/${vars.length} set` : env ? `${env.problems.length} problem(s)` : "press Sync Now to validate"}
        />
        <StatusTile
          label="Backblaze B2"
          tone={b2 ? (b2.ok ? "ok" : "bad") : "idle"}
          detail={b2 ? (b2.bucket ?? "configured") : "press Sync Now to authorize"}
          title={b2 ? `${b2.bucket ?? ""} · ${b2.region}${b2.ms !== null ? ` · ${b2.ms}ms` : ""}${b2.error ? ` · ${b2.error}` : ""}` : undefined}
        />
      </div>

      {/* ---- problems (only when the last probe found any) ---- */}
      {result && result.problems.length > 0 ? (
        <div className="px-4 pt-3 sm:px-5">
          <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
            {result.problems.slice(0, 8).map((p) => (
              <li key={p} className="flex gap-1.5 text-[10px] leading-snug text-amber-900">
                <span aria-hidden="true">•</span>
                <span className="min-w-0 break-words">{p}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* ---- footer note ---- */}
      <p className="mt-3 border-t border-slate-100 px-4 py-2.5 text-[10px] leading-snug text-slate-500 sm:px-5">
        Sync Now verifies env vars, runs idempotent schema/table checks on live Supabase, stamps the time above, and refreshes it immediately. Secrets
        are never displayed.
      </p>

      {/* ---- Turso offload: connection, live row counts, migrate / purge ---- */}
      <TursoMigrationCard canEdit={canEdit} />

      {/* ---- schema & table health: Supabase checklist + Turso tables ---- */}
      <SchemaHealthCard canEdit={canEdit} />
    </section>
  );
}
