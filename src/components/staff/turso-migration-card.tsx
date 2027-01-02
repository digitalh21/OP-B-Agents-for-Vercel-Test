"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Database, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * "Turso Storage Offload & Migration" — lives inside the Admin Control Panel's
 * Supabase & Environment Sync Status card.
 *
 * Shows the live connection badge, Supabase vs Turso row counts for the Audit
 * Trail and Support Tickets, and the two one-click actions:
 *   1. Migrate Existing Data (Supabase -> Turso)  — idempotent, INSERT OR IGNORE
 *   2. Free Supabase Space (Purge Migrated Rows)  — only enabled once Turso holds
 *      at least as many rows as Supabase
 */

type AuditCounts = { audit_logs: number; admin_audit_logs: number; profile_activity_logs: number; total: number };

type Status = {
  turso: { configured: boolean; connected: boolean; host: string | null; error: string | null; ms: number | null };
  supabase: { audit: AuditCounts; support: { tickets: number; messages: number; closedTickets: number }; databaseSizeBytes: number | null };
  tursoRows: { audit: AuditCounts; support: { tickets: number; messages: number } };
  ready: { audit: boolean; support: boolean; purge: boolean };
  checkedAt: string;
};

const num = (n: number | null | undefined) => Number(n ?? 0).toLocaleString("en-IN");

function mb(bytes: number | null | undefined): string {
  if (!bytes) return "—";
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function TursoMigrationCard({ canEdit }: { canEdit: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"migrate" | "purge" | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/turso-migration", { cache: "no-store" });
      const json = (await safeJson(res)) as Status & { error?: string };
      if (res.ok) setStatus(json);
      else toast.error(json?.error ?? "Could not read the Turso migration status");
    } catch {
      toast.error("Could not read the Turso migration status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: "migrate" | "purge") {
    if (action === "purge") {
      const okToPurge = window.confirm(
        "Delete the already-migrated Audit Trail rows and CLOSED tickets from Supabase?\n\n" +
          "Only rows proven to exist in Turso are removed. Leads, users, slabs, settings and open tickets are never touched.",
      );
      if (!okToPurge) return;
    }
    setBusy(action);
    try {
      const res = await fetch("/api/admin/turso-migration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = (await safeJson(res)) as {
        error?: string;
        audit?: Record<string, { inserted?: number; deleted?: number; read?: number }>;
        support?: { ticketsInserted?: number; messagesInserted?: number; ticketsDeleted?: number; messagesDeleted?: number; openTicketsRetained?: number };
        vacuum?: { ok: boolean; error: string | null };
        status?: Status;
      };
      if (!res.ok) throw new Error(json?.error ?? `Request failed (${res.status})`);

      if (action === "migrate") {
        const auditInserted = Object.values(json.audit ?? {}).reduce((sum, a) => sum + Number(a.inserted ?? 0), 0);
        toast.success(`Migrated ${num(auditInserted)} audit row(s), ${num(json.support?.ticketsInserted)} ticket(s) and ${num(json.support?.messagesInserted)} message(s) into Turso`);
      } else {
        const auditDeleted = Object.values(json.audit ?? {}).reduce((sum, a) => sum + Number(a.deleted ?? 0), 0);
        toast.success(`Freed Supabase: ${num(auditDeleted)} audit row(s) and ${num(json.support?.ticketsDeleted)} closed ticket(s) removed`, {
          description: json.vacuum?.ok ? "VACUUM completed." : `Space is reclaimed by autovacuum (${json.vacuum?.error ?? "VACUUM unavailable"}).`,
        });
      }
      if (json.status) setStatus(json.status);
      else await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Migration failed");
    } finally {
      setBusy(null);
    }
  }

  const connected = Boolean(status?.turso.connected);
  const configured = Boolean(status?.turso.configured);
  const canPurge = Boolean(status?.ready.purge) && canEdit && !busy;

  const rows = [
    {
      label: "Audit Trail",
      hint: `${num(status?.supabase.audit.audit_logs)} system · ${num(status?.supabase.audit.admin_audit_logs)} admin · ${num(status?.supabase.audit.profile_activity_logs)} profile`,
      supabase: num(status?.supabase.audit.total),
      turso: num(status?.tursoRows.audit.total),
      ready: Boolean(status?.ready.audit),
    },
    {
      label: "Support Tickets",
      hint: `${num(status?.supabase.support.messages)} messages · ${num(status?.supabase.support.closedTickets)} closed`,
      supabase: num(status?.supabase.support.tickets),
      turso: num(status?.tursoRows.support.tickets),
      ready: Boolean(status?.ready.support),
    },
  ];

  return (
    <div className="border-t border-slate-100 px-4 py-4 sm:px-5">
      {/* ---- header + connection badge ---- */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Turso Storage Offload &amp; Migration
        </p>
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wide",
              connected ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-700",
            )}
            title={status?.turso.host ?? undefined}
          >
            {loading ? "Checking…" : connected ? "Turso Connected" : configured ? "Turso Unreachable" : "Env Vars Missing"}
          </span>
          <Button size="sm" variant="outline" disabled={loading || Boolean(busy)} onClick={() => void load()} className="gap-1.5">
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Refresh
          </Button>
        </div>
      </div>

      {status && !configured ? (
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-snug text-amber-900">
          Set <code className="font-mono">TURSO_DATABASE_URL</code> and <code className="font-mono">TURSO_AUTH_TOKEN</code> to switch the Audit Trail and Support &amp; Requests to Turso. Until then both modules keep
          reading and writing Supabase.
        </p>
      ) : null}
      {status && configured && !connected && status.turso.error ? (
        <p className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] leading-snug text-rose-900">Turso error: {status.turso.error}</p>
      ) : null}

      {/* ---- side-by-side counts ---- */}
      <div className="scroll-x mt-3 rounded-xl border border-slate-200">
        <table className="w-full text-left text-[11px]">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
            <tr>
              <th className="px-3 py-2 font-bold">Module</th>
              <th className="px-3 py-2 text-right font-bold">Supabase Rows</th>
              <th className="px-3 py-2 text-right font-bold">Turso Rows</th>
              <th className="px-3 py-2 text-right font-bold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {rows.map((r) => (
              <tr key={r.label}>
                <td className="px-3 py-2">
                  <p className="font-semibold text-slate-800">{r.label}</p>
                  <p className="text-[10px] text-slate-500">{r.hint}</p>
                </td>
                <td className="px-3 py-2 text-right font-mono text-slate-700">{r.supabase}</td>
                <td className="px-3 py-2 text-right font-mono text-slate-700">{r.turso}</td>
                <td className="px-3 py-2 text-right">
                  <span className={cn("inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase", r.ready ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-100 text-slate-500")}>
                    {r.ready ? "In sync" : "Pending"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ---- actions ---- */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!configured || !canEdit || Boolean(busy)} onClick={() => void run("migrate")} className="gap-1.5 bg-blue-700 text-white shadow-sm hover:bg-blue-800">
          {busy === "migrate" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
          Migrate Existing Data (Supabase → Turso)
        </Button>
        <Button size="sm" variant="outline" disabled={!canPurge} onClick={() => void run("purge")} className="gap-1.5 border-rose-200 text-rose-700 hover:bg-rose-50">
          {busy === "purge" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          Free Supabase Space (Purge Migrated Rows)
        </Button>
        <span className="text-[10px] text-slate-500">
          Supabase size: <strong className="text-slate-700">{mb(status?.supabase.databaseSizeBytes)}</strong>
          {!canEdit ? " · read-only" : ""}
        </span>
      </div>

      <p className="mt-2 text-[10px] leading-snug text-slate-500">
        Migration copies rows in batches with <code className="font-mono">INSERT OR IGNORE</code> keyed on id, so it can be re-run safely. Purge is unlocked only when Turso holds at least as many rows as Supabase, and
        removes only audit logs and closed tickets — leads, users, slabs, settings and open tickets stay in Supabase.
      </p>
    </div>
  );
}
