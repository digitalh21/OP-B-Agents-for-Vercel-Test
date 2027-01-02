"use client";

import { useState } from "react";
import { RefreshCcw } from "lucide-react";
import { AgsLoaderInline } from "@/components/ui/ags-loader";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { safeJson } from "@/lib/safe-json";

type Report = {
  ok?: boolean;
  error?: string;
  read?: number;
  written?: number;
  failed?: number;
  syncedAt?: string;
  tables?: Record<string, { read: number; written: number; failed: number; error?: string }>;
};

/**
 * "Sync Turso → Supabase" — Admin Control Panel → DATABASE & ENV.
 *
 * Backfills the helpdesk and audit rows that were written to Turso into the Supabase
 * ledgers using idempotent upserts on turso_id (ON CONFLICT DO UPDATE), so re-running is
 * always safe and nothing is deleted from either store. Per-table results are shown, and a
 * failing table never hides the others.
 */
export function TursoSyncButton() {
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<Report | null>(null);

  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/turso-sync", { method: "POST", cache: "no-store" });
      const json = (await safeJson(res)) as Report;
      setLast(json);
      if (!res.ok || json?.ok === false) {
        toast.error(json?.error ?? `Backfill failed (HTTP ${res.status})`);
        return;
      }
      toast.success(`Turso → Supabase: ${json.written ?? 0} row(s) upserted, ${json.failed ?? 0} failed`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Backfill request failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => void run()} disabled={busy}>
        {busy ? <AgsLoaderInline className="mr-1.5" /> : <RefreshCcw className="mr-1.5 h-3.5 w-3.5" />}
        {busy ? "Syncing Turso → Supabase…" : "Sync Turso → Supabase"}
      </Button>
      {last ? (
        <span className="text-[11px] text-muted-foreground">
          read {last.read ?? 0} · upserted {last.written ?? 0} · failed {last.failed ?? 0}
          {last.syncedAt ? " · " + new Date(last.syncedAt).toLocaleTimeString("en-GB", { hour12: false }) : ""}
        </span>
      ) : null}
      {last?.tables ? (
        <ul className="w-full space-y-0.5 text-[10px] text-slate-500">
          {Object.entries(last.tables).map(([name, t]) => (
            <li key={name} className="font-mono">
              {name}: read {t.read}, upserted {t.written}
              {t.failed ? `, failed ${t.failed}` : ""}
              {t.error ? ` — ${String(t.error).slice(0, 90)}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
