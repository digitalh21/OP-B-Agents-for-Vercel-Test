"use client";

import { QueueBadge } from "@/components/shared/queue-badge";
import { deriveInitialQueueNo, deriveStepMinutes } from "@/lib/request-queue";
import { ManagementNotesPanel } from "@/components/shared/management-notes-panel";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Eye, HandCoins, RefreshCcw, XCircle } from "lucide-react";
import { toast } from "sonner";
import { SafeImage } from "@/components/shared/safe-image";
import { Button } from "@/components/ui/button";
import { EmptyState, Input, Stat } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { OpenLeadButton } from "@/components/shared/lead-peek";
import { FindProfileButton } from "@/components/shared/user-profile-modal";
import { SecureLink } from "@/components/shared/secure-link";
import { pingRequestCounts, useRequestCounts } from "@/components/shared/request-counts";
import {
  QueueProgressHeader,
  QueueSummaryBar,
  QueueTabs,
  QueueTypeTag,
  StatusControl,
  type StatusSummary,
} from "@/components/staff/request-queue-ui";
import { APPROVAL_TABS, type QueueCount, type QueueKey } from "@/lib/request-queues";
import { cn, dateTime, inr, num, timeAgo, waLink } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * Approvals Center — money approvals only.
 *
 *   Deals   (emerald) — payment proof review, commission credit
 *   Payouts (fuchsia) — wallet withdrawal requests
 *
 * The lead-side request queues (Corrections, Lead Requests, Replace Leads,
 * History Access, Lead Error Submissions, Support) moved to **Lead Submissions**.
 */

type Deal = {
  id: number;
  leadId: number;
  businessName: string;
  leadPhone: string;
  city: string | null;
  agentId: string;
  agentName: string;
  agentPhone: string | null;
  amount: string;
  commission: string;
  proofUrl: string | null;
  agentNote: string | null;
  status: string;
  reviewNote: string | null;
  rejectionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
};

type Payout = {
  id: number;
  userId: string;
  agentName: string;
  agentPhone: string | null;
  amount: string;
  method: string;
  destination: string | null;
  proofUrl: string | null;
  status: string;
  reviewNote: string | null;
  createdAt: string;
};

type Payload = {
  deals: Deal[];
  withdrawals: Payout[];
  summary?: Partial<Record<"deals" | "payouts", StatusSummary>>;
  commissionSummary: { approvedCommission: number; pendingCommission: number };
  pendingPayout: { total: number };
};

export function ApprovalsCenter() {
  const [data, setData] = useState<Payload | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string>("");
  const [zoom, setZoom] = useState<{ url: string; label: string; note: string | null } | null>(null);
  const [scale, setScale] = useState(1);
  const [dealScope, setDealScope] = useState<"PENDING" | "APPROVED" | "REJECTED">("PENDING");
  const [tab, setTab] = useState<QueueKey>("deals");
  const counts = useRequestCounts();

  const load = useCallback(async () => {
    const res = await fetch(`/api/approvals?scope=${dealScope}`, { cache: "no-store" });
    if (res.ok) setData((await safeJson(res)) as Payload);
  }, [dealScope]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(async () => {
    await load();
    pingRequestCounts();
  }, [load]);

  async function decide(kind: "deal" | "withdrawal", id: number, action: "APPROVE" | "REJECT") {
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

  /** Re-approve a rejected deal (Admin/HR/Manager) — the agent sees the reversal instantly. */
  async function reApprove(id: number) {
    setBusy(`deal-re-${id}`);
    const res = await fetch("/api/approvals/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "deal", id, action: "APPROVE", note: notes[`deal-re-${id}`] ?? "Re-approved after re-submission" }),
    });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) toast.success("Deal re-approved — commission credited");
    else toast.error(json?.error ?? "Action failed");
    await refresh();
    setBusy("");
  }

  /** Direct status change from either tab dropdown (Pending / Approved / Rejected). */
  async function setStatus(kind: "deal" | "withdrawal", id: number, status: string) {
    setBusy(`${kind}-${id}`);
    try {
      const res = await fetch("/api/approvals/decision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, id, status, note: notes[`${kind}-${id}`] ?? undefined }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (res.ok) toast.success(`Status → ${status.charAt(0) + status.slice(1).toLowerCase()}`);
      else toast.error(json?.error ?? "Status change failed");
    } catch {
      toast.error("Network error");
    }
    await refresh();
    setBusy("");
  }

  const sum = data?.summary;
  const queueCounts: Partial<Record<QueueKey, QueueCount>> = {
    deals: counts?.approvals.deals,
    payouts: counts?.approvals.payouts,
  };
  const pendingTotal = counts?.approvals.total ?? 0;
  const grandTotal = (counts?.approvals.deals.total ?? 0) + (counts?.approvals.payouts.total ?? 0);

  return (
    <div className="space-y-3 p-3 lg:p-6">
      <QueueProgressHeader title="Approvals Center" pending={pendingTotal} completed={Math.max(0, grandTotal - pendingTotal)} total={grandTotal} accent="bg-emerald-500" />

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="Deal approvals" value={num(counts?.approvals.deals.pending ?? 0)} hint="payment proof review" tone="warn" />
        <Stat label="Payout requests" value={num(counts?.approvals.payouts.pending ?? 0)} hint="wallet withdrawals" tone="info" />
        <Stat label="Approved commission" value={inr(data?.commissionSummary?.approvedCommission ?? 0)} tone="success" />
        <Stat label="Payouts awaiting" value={inr(data?.pendingPayout?.total ?? 0)} tone="info" />
      </div>

      <QueueTabs tabs={APPROVAL_TABS} active={tab} onChange={setTab} counts={queueCounts} alwaysShowBadge />

      {/* Management-only private notes & commands for the active approvals queue
          (never rendered for agents — the API is management-gated as well). */}
      <ManagementNotesPanel entityType="approval" entityId={`queue:${tab}`} compact />

      {/* ================= DEALS (emerald) ================= */}
      {tab === "deals" ? (
        <section aria-label="Deals">
          <QueueSummaryBar queue="deals" s={sum?.deals} />
          {/* Pending / Approved / Rejected scope */}
          <div className="mb-2 flex gap-1.5">
            {(["PENDING", "APPROVED", "REJECTED"] as const).map((sc) => (
              <button
                key={sc}
                onClick={() => setDealScope(sc)}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-xs font-semibold shadow-sm transition",
                  dealScope === sc ? "border-emerald-500 bg-white text-emerald-700" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300",
                )}
              >
                {sc === "APPROVED" ? "Approved" : sc === "REJECTED" ? "Rejected" : "Pending"}
              </button>
            ))}
          </div>
          <div className="space-y-2">
            {(data?.deals ?? []).length === 0 ? <EmptyState title="No deal submissions" hint="Agents submit payment screenshots with status 'Payment Approval Pending'." icon={<CheckCircle2 className="h-8 w-8 text-emerald-500" />} /> : null}
            {(data?.deals ?? []).map((d) => (
              <div key={d.id} className="rounded-xl border bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                      {d.businessName} <span className="text-xs text-muted-foreground">#{d.leadId}</span>
                      <QueueTypeTag queue="deals" label="Deal" />
                      <QueueBadge
                        entity="approval"
                        entityId={d.id}
                        initialQueueNo={deriveInitialQueueNo(d.id)}
                        stepMinutes={deriveStepMinutes(d.id)}
                        createdAt={d.createdAt}
                        canAdjust
                      />
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {d.agentName} · {d.city ?? "—"} · {timeAgo(d.createdAt)} <FindProfileButton userId={d.agentId} />
                    </p>
                    <p className="mt-1 text-xs">
                      Deal <strong>{inr(d.amount)}</strong> → commission <strong className="text-emerald-700">{inr(d.commission)}</strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <OpenLeadButton leadId={d.leadId} leadCode={`#${d.leadId}`} isStaff={true} />
                    <StatusControl status={d.status} queue="deals" busy={busy === `deal-${d.id}`} onChange={(s) => void setStatus("deal", d.id, s)} />
                    {d.agentPhone ? (
                      <SecureLink href={waLink(d.agentPhone, `Deal verification for ${d.businessName} (#${d.leadId})`)} className="text-xs text-emerald-600 underline">
                        WhatsApp agent
                      </SecureLink>
                    ) : null}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {d.proofUrl ? (
                    <button
                      onClick={() => {
                        setScale(1);
                        setZoom({ url: d.proofUrl!, label: `${d.businessName} · ${inr(d.amount)}`, note: d.agentNote });
                      }}
                      className="flex items-center gap-2 rounded-lg border p-1 text-[11px] text-emerald-700"
                    >
                      <Eye className="h-3.5 w-3.5 shrink-0" />
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <SafeImage src={d.proofUrl} alt="Payment proof" className="h-12 w-12 rounded object-cover" />
                      <span className="underline decoration-dotted">inspect &amp; zoom</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">No screenshot attached</span>
                  )}
                  {d.agentNote ? (
                    <p className="mt-1 w-full rounded bg-slate-50 p-1.5 text-[11px] text-slate-700">
                      <span className="font-semibold">Agent note:</span> {d.agentNote}
                    </p>
                  ) : null}
                </div>

                {d.status === "PENDING" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input
                      placeholder="Review note (optional)"
                      value={notes[`deal-${d.id}`] ?? ""}
                      onChange={(e) => setNotes({ ...notes, [`deal-${d.id}`]: e.target.value })}
                      className="h-11 w-full min-w-0 flex-1 sm:h-9"
                    />
                    <Button size="sm" variant="success" disabled={busy === `deal-${d.id}`} onClick={() => void decide("deal", d.id, "APPROVE")}>
                      <CheckCircle2 className="h-4 w-4" /> Approve &amp; credit
                    </Button>
                    <Button size="sm" variant="destructive" disabled={busy === `deal-${d.id}`} onClick={() => void decide("deal", d.id, "REJECT")}>
                      <XCircle className="h-4 w-4" /> Reject
                    </Button>
                    <p className="w-full text-[10px] text-muted-foreground">
                      Rejection reason is required — the agent sees it and gets a “Re-upload Proof” button.
                    </p>
                  </div>
                ) : (
                  <div className="mt-2 space-y-1.5">
                    {d.status === "REJECTED" ? (
                      <div className="rounded-lg border border-rose-200 bg-rose-50 p-2">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-rose-800">Rejection reason</p>
                        <p className="text-[11px] text-rose-700">{d.rejectionReason ?? d.reviewNote ?? "No reason recorded."}</p>
                      </div>
                    ) : null}
                    <p className="text-[11px] text-muted-foreground">
                      {d.reviewNote ?? "Reviewed"} · {d.decidedAt ? dateTime(d.decidedAt) : ""}
                    </p>
                    {/* Re-Submit / Re-Approve path for rejected deals */}
                    {d.status === "REJECTED" ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          placeholder="Re-approve note (optional)"
                          value={notes[`deal-re-${d.id}`] ?? ""}
                          onChange={(e) => setNotes({ ...notes, [`deal-re-${d.id}`]: e.target.value })}
                          className="h-11 w-full min-w-0 flex-1 sm:h-9"
                        />
                        <Button size="sm" variant="success" onClick={() => void reApprove(d.id)}>
                          <CheckCircle2 className="h-4 w-4" /> Re-Approve
                        </Button>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* ================= PAYOUTS (fuchsia) ================= */}
      {tab === "payouts" ? (
        <section aria-label="Payouts">
          <QueueSummaryBar queue="payouts" s={sum?.payouts} />
          <div className="space-y-2">
            {(data?.withdrawals ?? []).length === 0 ? <EmptyState title="No payout requests" hint="Agents request wallet withdrawals from their earnings page." icon={<HandCoins className="h-8 w-8 text-fuchsia-500" />} /> : null}
            {(data?.withdrawals ?? []).map((w) => (
              <div key={w.id} className="rounded-xl border bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                      {w.agentName} · {inr(w.amount)} <FindProfileButton userId={w.userId} />
                      <QueueTypeTag queue="payouts" label="Payout" />
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {w.method} → {w.destination ?? "—"} · {timeAgo(w.createdAt)}
                    </p>
                  </div>
                  <StatusControl status={w.status} queue="payouts" busy={busy === `withdrawal-${w.id}`} onChange={(s) => void setStatus("withdrawal", w.id, s)} />
                </div>
                {w.proofUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <SafeImage src={w.proofUrl} alt="Payout proof" className="mt-2 h-16 w-16 rounded-lg border object-cover" />
                ) : null}
                {w.status === "PENDING" ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input
                      placeholder="UTR / payment reference"
                      value={notes[`withdrawal-${w.id}`] ?? ""}
                      onChange={(e) => setNotes({ ...notes, [`withdrawal-${w.id}`]: e.target.value })}
                      className="h-11 w-full min-w-0 flex-1 sm:h-9"
                    />
                    <Button size="sm" variant="success" disabled={busy === `withdrawal-${w.id}`} onClick={() => void decide("withdrawal", w.id, "APPROVE")}>
                      <HandCoins className="h-4 w-4" /> Mark paid
                    </Button>
                    <Button size="sm" variant="destructive" disabled={busy === `withdrawal-${w.id}`} onClick={() => void decide("withdrawal", w.id, "REJECT")}>
                      <XCircle className="h-4 w-4" /> Reject
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-[11px] text-muted-foreground">{w.reviewNote ?? "Reviewed"} · change it any time with the status dropdown above</p>
                )}
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* proof zoom review */}
      <Sheet open={Boolean(zoom)} onOpenChange={(v) => !v && setZoom(null)} title="Payment proof review" description={zoom?.label}>
        <div className="space-y-3">
          {zoom?.note ? <p className="rounded-lg bg-slate-50 p-2 text-xs">{zoom.note}</p> : null}
          <div className="overflow-auto rounded-xl border bg-slate-50 p-2 thin-scroll">
            {zoom ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={zoom.url} alt={zoom.label} style={{ transform: `scale(${scale})` }} className="mx-auto origin-top transition-transform" />
            ) : null}
          </div>
          <div className="flex items-center justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setScale((z) => Math.max(0.5, z - 0.25))}>
              −
            </Button>
            <span className="w-14 text-center text-xs">{Math.round(scale * 100)}%</span>
            <Button variant="outline" size="sm" onClick={() => setScale((z) => Math.min(3, z + 0.25))}>
              +
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setScale(1)}>
              Reset
            </Button>
          </div>
          {zoom ? (
            <p className="text-[10px] text-muted-foreground">
              Close this sheet and use Reject on the deal card — the reason box there is stored and shown to the agent.
            </p>
          ) : null}
        </div>
      </Sheet>

      <Button variant="outline" className="w-full" onClick={() => void refresh()}>
        <RefreshCcw className="h-4 w-4" /> Refresh queue
      </Button>
    </div>
  );
}
