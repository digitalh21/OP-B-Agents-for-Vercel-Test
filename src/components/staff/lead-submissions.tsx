"use client";

import { QueueBadge } from "@/components/shared/queue-badge";
import { deriveInitialQueueNo, deriveStepMinutes } from "@/lib/request-queue";
import { ManagementNotesPanel } from "@/components/shared/management-notes-panel";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BadgeCheck, CheckCircle2, RefreshCcw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, Input } from "@/components/ui/field";
import { OpenLeadButton } from "@/components/shared/lead-peek";
import { FindProfileButton } from "@/components/shared/user-profile-modal";
import { TicketDesk } from "@/components/shared/ticket-desk";
import { pingRequestCounts, useRequestCounts } from "@/components/shared/request-counts";
import { LeadErrorsPanel } from "@/components/staff/lead-errors-panel";
import {
  QueueProgressHeader,
  QueueSummaryBar,
  QueueTabs,
  QueueTypeTag,
  StatusControl,
  type StatusSummary,
} from "@/components/staff/request-queue-ui";
import { LEAD_SUBMISSION_TABS, type QueueCount, type QueueKey } from "@/lib/request-queues";
import { timeAgo } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * Lead Submissions — the six request queues that arrive from agents:
 *
 *   Corrections · Lead Requests · Replace Leads · History Access
 *   Lead Error Submissions · Support and Request
 *
 * Each tab has its own colour theme and a live count badge fed by
 * `/api/request-counts`, and every row inside a tab carries a request tag in
 * that same colour. Decisions go through the existing APIs; after each one the
 * queues reload and every badge in the app is pinged to refresh.
 */

type Correction = {
  id: number;
  leadId: number;
  businessName: string;
  userId: string;
  agentName: string;
  reason: string;
  requestedStatus: string | null;
  status: string;
  resolvedNote: string | null;
  createdAt: string;
};

type LeadRequest = {
  id: number;
  userId: string;
  agentName: string;
  quantity: number;
  note: string | null;
  status: string;
  nicheName: string | null;
  createdAt: string;
  kind?: string;
};

type ReplaceReq = {
  id: number;
  kind: string;
  leadId: number | null;
  businessName: string | null;
  leadCode: string | null;
  leadStatus: string | null;
  agentId: string;
  agentName: string;
  nicheName: string | null;
  quantity: number;
  reason: string | null;
  note: string | null;
  status: string;
  resolvedNote: string | null;
  createdAt: string;
};

type HistoryReq = {
  id: number;
  leadId: number;
  businessName: string | null;
  leadCode: string | null;
  agentId: string;
  agentName: string;
  reason: string | null;
  status: string;
  resolvedNote: string | null;
  createdAt: string;
};

type Payload = {
  corrections: Correction[];
  leadRequests: LeadRequest[];
  replaces?: ReplaceReq[];
  historyAccess?: HistoryReq[];
  summary?: Partial<Record<"corrections" | "leadRequests" | "replaces" | "historyAccess", StatusSummary>>;
};

const TAB_KEYS = LEAD_SUBMISSION_TABS.map((t) => t.key) as QueueKey[];

export function LeadSubmissions() {
  const [data, setData] = useState<Payload | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState<QueueKey>("corrections");
  const [loading, setLoading] = useState(true);
  const counts = useRequestCounts();

  /** Deep link support: /lead-submissions?tab=leadErrors (used by the old /lead-errors route). */
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("tab");
    if (wanted && (TAB_KEYS as string[]).includes(wanted)) setTab(wanted as QueueKey);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/approvals?scope=ALL", { cache: "no-store" });
      if (res.ok) setData((await safeJson(res)) as Payload);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    await load();
    pingRequestCounts();
  }, [load]);

  /* ------------------------------------------------------------------ */
  /* Decisions                                                           */
  /* ------------------------------------------------------------------ */

  async function decide(kind: "correction" | "leadRequest", id: number, action: "APPROVE" | "REJECT") {
    setBusy(`${kind}-${id}`);
    const res = await fetch("/api/approvals/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, id, action, note: notes[`${kind}-${id}`] ?? undefined }),
    });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) toast.success(`${action === "APPROVE" ? "Approved" : "Rejected"} successfully`);
    else toast.error(json?.error ?? "Action failed");
    await refresh();
    setBusy("");
  }

  async function decideReplace(id: number, action: "APPROVE" | "REJECT") {
    setBusy(`replace-${id}`);
    const res = await fetch("/api/leads/requests", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action, note: notes[`replace-${id}`] ?? undefined }),
    });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) toast.success(action === "APPROVE" ? "Lead returned to pool and replacement assigned" : "Request rejected");
    else toast.error(json?.error ?? "Action failed");
    await refresh();
    setBusy("");
  }

  async function decideHistory(id: number, action: "APPROVE" | "REJECT") {
    setBusy(`history-${id}`);
    const res = await fetch("/api/leads/history-access", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action }),
    });
    if (res.ok) toast.success(action === "APPROVE" ? "History access granted" : "Access denied");
    else toast.error(((await safeJson(res)) as { error?: string }).error ?? "Action failed");
    await refresh();
    setBusy("");
  }

  /** Direct status change from any tab dropdown (Pending / Approved / Rejected). */
  async function setStatus(kind: "correction" | "leadRequest" | "replace" | "history", id: number, status: string) {
    setBusy(`${kind}-${id}`);
    try {
      let res: Response;
      if (kind === "replace") {
        res = await fetch("/api/leads/requests", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, status, note: notes[`replace-${id}`] ?? undefined }),
        });
      } else if (kind === "history") {
        res = await fetch("/api/leads/history-access", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, status }),
        });
      } else {
        res = await fetch("/api/approvals/decision", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, id, status, note: notes[`${kind}-${id}`] ?? undefined }),
        });
      }
      const json = (await safeJson(res)) as { error?: string };
      if (res.ok) toast.success(`Status → ${status.charAt(0) + status.slice(1).toLowerCase()}`);
      else toast.error(json?.error ?? "Status change failed");
    } catch {
      toast.error("Network error");
    }
    await refresh();
    setBusy("");
  }

  /* ------------------------------------------------------------------ */
  /* Derived data                                                        */
  /* ------------------------------------------------------------------ */

  const corrections = data?.corrections ?? [];
  const leadRequests = useMemo(() => (data?.leadRequests ?? []).filter((r) => (r.kind ?? "NEW_LEADS") !== "REPLACE_LEAD"), [data]);
  const replaces = useMemo(() => (data?.replaces ?? []).filter((r) => r.kind === "REPLACE_LEAD"), [data]);
  const historyAccess = data?.historyAccess ?? [];
  const sum = data?.summary;

  const queueCounts: Partial<Record<QueueKey, QueueCount>> = {
    corrections: counts?.submissions.corrections,
    leadRequests: counts?.submissions.leadRequests,
    replaces: counts?.submissions.replaces,
    historyAccess: counts?.submissions.historyAccess,
    leadErrors: counts?.submissions.leadErrors,
    support: counts?.submissions.support,
  };
  const pendingTotal = counts?.submissions.total ?? 0;
  const grandTotal = Object.values(queueCounts).reduce((n, c) => n + (c?.total ?? 0), 0);

  return (
    <div className="space-y-3 p-3 lg:p-6">
      <QueueProgressHeader title="Lead Submissions" pending={pendingTotal} completed={Math.max(0, grandTotal - pendingTotal)} total={grandTotal} accent="bg-indigo-500" pill />

      <QueueTabs tabs={LEAD_SUBMISSION_TABS} active={tab} onChange={setTab} counts={queueCounts} layout="equal" />

      {/* Management-only private notes & commands for the active request queue. */}
      <ManagementNotesPanel entityType="submission" entityId={`queue:${tab}`} compact />

      {loading && !data ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Loading requests...</p>
      ) : null}

      {/* ================= CORRECTIONS (amber) ================= */}
      {data && tab === "corrections" ? (
        <section aria-label="Corrections">
          <QueueSummaryBar queue="corrections" s={sum?.corrections} />
          <div className="space-y-2">
            {corrections.length === 0 ? <EmptyState title="No correction requests" hint="Agents raise these with the 'Any mistake happen?' button." icon="🛠️" /> : null}
            {corrections.map((c) => (
              <div key={c.id} className="rounded-xl border bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                      {c.businessName} <span className="text-xs text-muted-foreground">#{c.leadId}</span>
                      <QueueTypeTag queue="corrections" label="Correction" />
                      <QueueBadge
                        entity="correction"
                        entityId={c.id}
                        initialQueueNo={deriveInitialQueueNo(c.id)}
                        stepMinutes={deriveStepMinutes(c.id)}
                        createdAt={c.createdAt}
                        canAdjust
                      />
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {c.agentName} · {timeAgo(c.createdAt)} <FindProfileButton userId={c.userId} />
                    </p>
                    <p className="mt-1 rounded-lg bg-slate-50 p-2 text-xs">“{c.reason}”</p>
                    {c.requestedStatus ? <p className="mt-1 text-[11px] font-semibold text-amber-800">wants → {c.requestedStatus}</p> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <OpenLeadButton leadId={c.leadId} leadCode={`#${c.leadId}`} isStaff={true} />
                    <StatusControl status={c.status} queue="corrections" busy={busy === `correction-${c.id}`} onChange={(s) => void setStatus("correction", c.id, s)} />
                  </div>
                </div>
                {c.status === "PENDING" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input
                      placeholder="Resolver note"
                      value={notes[`correction-${c.id}`] ?? ""}
                      onChange={(e) => setNotes({ ...notes, [`correction-${c.id}`]: e.target.value })}
                      className="h-11 w-full min-w-0 flex-1 sm:h-9"
                    />
                    <Button size="sm" variant="success" disabled={busy === `correction-${c.id}`} onClick={() => void decide("correction", c.id, "APPROVE")}>
                      <BadgeCheck className="h-4 w-4" /> Approve &amp; unlock
                    </Button>
                    <Button size="sm" variant="destructive" disabled={busy === `correction-${c.id}`} onClick={() => void decide("correction", c.id, "REJECT")}>
                      <XCircle className="h-4 w-4" /> Reject
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-muted-foreground">{c.resolvedNote ?? "Reviewed"}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ================= LEAD REQUESTS (blue) ================= */}
      {data && tab === "leadRequests" ? (
        <section aria-label="Lead Requests">
          <QueueSummaryBar queue="leadRequests" s={sum?.leadRequests} />
          <div className="space-y-2">
            {leadRequests.length === 0 ? <EmptyState title="No lead requests" hint="Agents who finish their daily list request more leads here." icon="📋" /> : null}
            {leadRequests.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                    {r.agentName} wants {r.quantity} leads <FindProfileButton userId={r.userId} />
                    <QueueTypeTag queue="leadRequests" label="Lead Request" />
                    <QueueBadge
                      entity="lead_request"
                      entityId={r.id}
                      initialQueueNo={deriveInitialQueueNo(r.id)}
                      stepMinutes={deriveStepMinutes(r.id)}
                      createdAt={r.createdAt}
                      canAdjust
                    />
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {r.nicheName ?? "Any niche"} · {r.note ?? "no note"} · {timeAgo(r.createdAt)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {r.status === "PENDING" ? (
                    <>
                      <Button size="sm" variant="success" disabled={busy === `leadRequest-${r.id}`} onClick={() => void decide("leadRequest", r.id, "APPROVE")}>
                        <CheckCircle2 className="h-4 w-4" /> Assign
                      </Button>
                      <Button size="sm" variant="destructive" disabled={busy === `leadRequest-${r.id}`} onClick={() => void decide("leadRequest", r.id, "REJECT")}>
                        <XCircle className="h-4 w-4" />
                      </Button>
                    </>
                  ) : null}
                  <StatusControl status={r.status} queue="leadRequests" busy={busy === `leadRequest-${r.id}`} onChange={(s) => void setStatus("leadRequest", r.id, s)} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ================= REPLACE LEADS (purple) ================= */}
      {data && tab === "replaces" ? (
        <section aria-label="Replace Leads">
          <QueueSummaryBar queue="replaces" s={sum?.replaces} />
          <div className="space-y-2">
            {replaces.length === 0 ? <EmptyState title="No replacement requests" hint="Agents file these with “Request Replace Lead”." icon="🔁" /> : null}
            {replaces.map((r) => (
              <div key={r.id} className="rounded-xl border bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                      {r.businessName ?? "—"}{" "}
                      <span className="text-xs text-muted-foreground">
                        #{r.leadId ?? "—"} · {r.leadCode ?? ""}
                      </span>
                      <QueueTypeTag queue="replaces" label="Replace Lead" />
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {r.agentName} · {r.nicheName ?? "—"} · stage {r.leadStatus?.replace("_", " ") ?? "—"} · {timeAgo(r.createdAt)} <FindProfileButton userId={r.agentId} />
                    </p>
                    <p className="mt-1 rounded-lg bg-slate-50 p-2 text-xs">
                      <span className="font-semibold">Reason:</span> {r.reason ?? r.note ?? "—"}
                    </p>
                  </div>
                  <StatusControl status={r.status} queue="replaces" busy={busy === `replace-${r.id}`} onChange={(s) => void setStatus("replace", r.id, s)} />
                </div>
                {r.status === "PENDING" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input
                      placeholder="Reviewer note (optional)"
                      value={notes[`replace-${r.id}`] ?? ""}
                      onChange={(e) => setNotes({ ...notes, [`replace-${r.id}`]: e.target.value })}
                      className="h-11 w-full min-w-0 flex-1 sm:h-9"
                    />
                    <Button size="sm" variant="success" disabled={busy === `replace-${r.id}`} onClick={() => void decideReplace(r.id, "APPROVE")}>
                      <CheckCircle2 className="h-4 w-4" /> Approve &amp; replace
                    </Button>
                    <Button size="sm" variant="destructive" disabled={busy === `replace-${r.id}`} onClick={() => void decideReplace(r.id, "REJECT")}>
                      <XCircle className="h-4 w-4" /> Reject
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-muted-foreground">{r.resolvedNote ?? "Reviewed"}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ================= HISTORY ACCESS (teal) ================= */}
      {data && tab === "historyAccess" ? (
        <section aria-label="History Access">
          <QueueSummaryBar queue="historyAccess" s={sum?.historyAccess} />
          <div className="space-y-2">
            {historyAccess.length === 0 ? <EmptyState title="No history access requests" hint="Agents request past call notes when history is hidden." icon="🕵️" /> : null}
            {historyAccess.map((h) => (
              <div key={h.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border bg-white p-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                    {h.businessName ?? "—"}{" "}
                    <span className="text-xs text-muted-foreground">
                      #{h.leadId} · {h.leadCode ?? ""}
                    </span>
                    <QueueTypeTag queue="historyAccess" label="History Access" />
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    {h.agentName} · {timeAgo(h.createdAt)} <FindProfileButton userId={h.agentId} />
                  </p>
                  {h.reason ? <p className="mt-1 rounded-lg bg-slate-50 p-2 text-xs">{h.reason}</p> : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {h.status === "PENDING" ? (
                    <>
                      <Button size="sm" variant="success" disabled={busy === `history-${h.id}`} onClick={() => void decideHistory(h.id, "APPROVE")}>
                        <CheckCircle2 className="h-4 w-4" /> Grant
                      </Button>
                      <Button size="sm" variant="destructive" disabled={busy === `history-${h.id}`} onClick={() => void decideHistory(h.id, "REJECT")}>
                        <XCircle className="h-4 w-4" />
                      </Button>
                    </>
                  ) : null}
                  <StatusControl status={h.status} queue="historyAccess" busy={busy === `history-${h.id}`} onChange={(s) => void setStatus("history", h.id, s)} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ================= LEAD ERROR SUBMISSIONS (rose) ================= */}
      {data && tab === "leadErrors" ? <LeadErrorsPanel embedded /> : null}

      {/* ================= SUPPORT AND REQUEST (indigo) ================= */}
      {data && tab === "support" ? <TicketDesk isStaff embedded /> : null}

      {tab !== "leadErrors" && tab !== "support" ? (
        <Button variant="outline" className="w-full" onClick={() => void refresh()}>
          <RefreshCcw className="h-4 w-4" /> Refresh queues
        </Button>
      ) : null}
    </div>
  );
}
