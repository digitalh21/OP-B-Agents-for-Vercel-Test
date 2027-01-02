"use client";

import { useMemo, useState } from "react";
import { IndianRupee, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  CALL_OUTCOMES,
  MY_LEADS_STATUS_PILLS,
  QUICK_STATUS_KEYS,
  formatInr,
  type MyLeadsStatusKey,
} from "@/lib/my-leads";

/* ------------------------------------------------------------------ */
/* Transport helpers — never throw, always a JSON error message        */
/* ------------------------------------------------------------------ */

export type LeadReportPayload = {
  status: string;
  notes: string;
  callOutcome?: string;
  /** ₹ amount as typed by the agent (string so "25000.50" survives). */
  leadCloseAmount?: string;
  callbackAt?: string;
  durationSeconds?: number;
  callStartedAt?: string | null;
  logId?: number | null;
  proofUrl?: string | null;
  uploadId?: number | null;
  paymentNote?: string;
  whatsappSent?: boolean;
  whatsappTemplateId?: number;
};

export type LeadReportResult =
  | { ok: true; submitted: true; status: string; lead: Record<string, unknown> }
  | { ok: false; error: string };

/**
 * Reads a response body as JSON without ever throwing the dreaded
 * `Unexpected token 'A'` (an HTML error page / plain-text 405). Anything that
 * is not JSON is turned into a short, human error message.
 */
export async function readJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text().catch(() => "");
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    const snippet = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
    return { error: snippet || `Server returned a non-JSON response (${res.status})` };
  }
}

/** ONE place that talks to the report API — used by the 8 layouts + the detail view. */
export async function submitLeadReport(
  leadId: number,
  payload: LeadReportPayload,
): Promise<LeadReportResult> {
  try {
    const res = await fetch(`/api/agent/leads/${leadId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "report", ...payload }),
      cache: "no-store",
    });
    const json = await readJsonSafe(res);
    if (!res.ok || json?.error) {
      return {
        ok: false,
        error: typeof json.error === "string" && json?.error ? json?.error : `Could not save (HTTP ${res.status})`,
      };
    }
    return {
      ok: true,
      submitted: true,
      status: String(json.status ?? payload.status),
      lead: (json.lead as Record<string, unknown>) ?? {},
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? `Network error: ${error.message}` : "Network error",
    };
  }
}

/**
 * Direct Turso audit beacon — fires after a successful save and never blocks
 * the UI. The endpoint runs on the Edge runtime and writes straight into
 * `turso_audit_logs` (fetch-based libSQL client). Failures are ignored: the
 * report route already writes the same event server-side.
 */
export function notifyLeadAudit(entry: {
  leadId: number;
  action: string;
  detail?: string;
  meta?: Record<string, unknown>;
}): void {
  try {
    void fetch("/api/audit/lead-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entry),
      keepalive: true,
      cache: "no-store",
    }).catch(() => undefined);
  } catch {
    /* never let an audit beacon break the workspace */
  }
}

/* ------------------------------------------------------------------ */
/* Quick report form (Focus Dialer, drawer, bottom sheet)              */
/* ------------------------------------------------------------------ */

export function QuickReportForm({
  leadId,
  currentStatus,
  currentAmount,
  currentOutcome,
  onDone,
  dark = false,
  compact = false,
  allowPaymentApproval = false,
  submitLabel = "Submit & lock report",
}: {
  leadId: number;
  currentStatus?: string | null;
  currentAmount?: string | null;
  currentOutcome?: string | null;
  onDone?: (result: { status: string; lead: Record<string, unknown> }) => void | Promise<void>;
  dark?: boolean;
  compact?: boolean;
  allowPaymentApproval?: boolean;
  submitLabel?: string;
}) {
  const initial = String(currentStatus ?? "").toUpperCase();
  const [status, setStatus] = useState<string>(
    (QUICK_STATUS_KEYS as readonly string[]).includes(initial) ? initial : "IN_PROGRESS",
  );
  const [notes, setNotes] = useState("");
  const [outcome, setOutcome] = useState<string>(
    currentOutcome && (CALL_OUTCOMES as readonly string[]).includes(currentOutcome) ? currentOutcome : "Connected",
  );
  const [amount, setAmount] = useState<string>(() => {
    const n = Number(String(currentAmount ?? "").replace(/[^0-9.]/g, ""));
    return Number.isFinite(n) && n > 0 ? String(n) : "";
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const statuses = useMemo(
    () =>
      MY_LEADS_STATUS_PILLS.filter(
        (p) => (QUICK_STATUS_KEYS as readonly string[]).includes(p.key) || (allowPaymentApproval && p.key === "PAYMENT_APPROVAL"),
      ),
    [allowPaymentApproval],
  );

  const notesOk = notes.trim().length >= 3;
  const canSubmit = !busy && notesOk;

  async function submit() {
    if (!canSubmit) {
      setError(notesOk ? "Please wait…" : "Call notes / reason is required (min 3 characters).");
      return;
    }
    setBusy(true);
    setError(null);
    const payload: LeadReportPayload = {
      status,
      notes: notes.trim(),
      callOutcome: outcome,
      leadCloseAmount: amount.trim() === "" ? undefined : amount.trim(),
    };
    const result = await submitLeadReport(leadId, payload);
    if (!result.ok) {
      setError(result?.error);
      toast.error(result?.error);
      setBusy(false);
      return;
    }
    notifyLeadAudit({
      leadId,
      action: "CALL_REPORT_SUBMITTED",
      detail: `My Leads quick update → ${status}${payload.leadCloseAmount ? ` · ₹${payload.leadCloseAmount}` : ""} · ${payload.notes}`,
      meta: { status, callOutcome: outcome, leadCloseAmount: payload.leadCloseAmount ?? null, source: "quick_form" },
    });
    toast.success("Lead status updated");
    setNotes("");
    setBusy(false);
    await onDone?.({ status: result.status, lead: result.lead });
  }

  const labelCls = dark
    ? "text-[10px] font-bold uppercase tracking-wide text-slate-400"
    : "text-[10px] font-bold uppercase tracking-wide text-slate-500";
  const inputCls = dark
    ? "w-full rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-sm text-slate-100 outline-none focus:ring-2 focus:ring-blue-500/40"
    : "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-blue-500/30";

  return (
    <div className={cn("space-y-2.5", compact && "space-y-2")}>
      <div>
        <p className={labelCls}>Status</p>
        <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label="Lead status">
          {statuses.map((p) => {
            const active = status === p.key;
            return (
              <button
                key={p.key}
                type="button"
                onClick={() => setStatus(p.key as MyLeadsStatusKey)}
                aria-pressed={active}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-bold transition-colors",
                  active
                    ? dark
                      ? "border-blue-400 bg-blue-500/20 text-blue-200"
                      : "border-blue-600 bg-blue-600 text-white"
                    : dark
                      ? "border-slate-700 bg-slate-800 text-slate-300 hover:border-blue-500/50"
                      : "border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700",
                )}
              >
                <span className={cn("h-2 w-2 rounded-full", p.dot)} aria-hidden />
                {p.label}
              </button>
            );
          })}
        </div>
        {status === "PAYMENT_APPROVAL" ? (
          <p className="mt-1 text-[10px] font-semibold text-violet-600">
            Payment Approval needs a payment screenshot — open the lead to attach it.
          </p>
        ) : null}
      </div>

      <div>
        <p className={labelCls}>Call Notes / Reason *</p>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={compact ? 2 : 3}
          placeholder="What did the prospect say? Next action, best time to call back…"
          className={cn(inputCls, "mt-1 resize-y")}
        />
        {!notesOk && notes.length > 0 ? (
          <p className="mt-1 text-[10px] font-semibold text-rose-600">At least 3 characters are required.</p>
        ) : null}
      </div>

      <div className={cn("grid gap-2", compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2")}>
        <div>
          <p className={labelCls}>Call Outcome</p>
          <select
            value={outcome}
            onChange={(e) => setOutcome(e.target.value)}
            className={cn(inputCls, "mt-1")}
            aria-label="Call outcome"
          >
            {CALL_OUTCOMES.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
        <div>
          <p className={labelCls}>Lead Close Amount (₹)</p>
          <div className="relative mt-1">
            <IndianRupee
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-emerald-600"
              aria-hidden
            />
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              placeholder="25000"
              className={cn(inputCls, "pl-8 tabular-nums")}
              aria-label="Lead close amount in rupees"
            />
          </div>
          {amount && formatInr(amount) ? (
            <p className="mt-0.5 text-[10px] font-semibold text-emerald-700">Quoted / agreed: {formatInr(amount)}</p>
          ) : null}
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className={cn(
            "rounded-lg px-2.5 py-1.5 text-[11px] font-semibold",
            dark ? "bg-rose-500/15 text-rose-300" : "bg-rose-50 text-rose-700",
          )}
        >
          {error}
        </p>
      ) : null}

      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy}
        aria-disabled={!canSubmit}
        className={cn(
          "flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-bold text-white transition-colors disabled:opacity-60",
          canSubmit ? "bg-blue-600 hover:bg-blue-700" : "bg-slate-400",
        )}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
        {busy ? "Saving…" : submitLabel}
      </button>
    </div>
  );
}
