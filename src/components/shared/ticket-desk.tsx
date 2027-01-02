"use client";

import { QueueBadge } from "@/components/shared/queue-badge";
import { ManagementNotesPanel } from "@/components/shared/management-notes-panel";
import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, Loader2, MessageSquare, Trash2, Plus, RefreshCcw, Send, Ticket as TicketIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Input, Label, NativeSelect, SectionCard, Stat, Textarea } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { OpenLeadButton } from "@/components/shared/lead-peek";
import { cn, dateTime, timeAgo } from "@/lib/utils";
import { SecureLink } from "@/components/shared/secure-link";
import { AttachmentPreview, type ChatAttachment } from "@/components/shared/attachment-preview";
import { QueueTypeTag } from "@/components/staff/request-queue-ui";
import { AttachButton, AttachmentChip, useAttachmentUpload } from "@/components/shared/attachment-composer";
import { safeJson } from "@/lib/safe-json";
import { startPoll } from "@/lib/client-guard";

type Ticket = {
  id: number;
  userId?: string;
  leadId?: number | null;
  ticketNumber: string;
  category: string;
  subject: string;
  details: string;
  proofUrl: string | null;
  proof?: ChatAttachment | null;
  status: string;
  priority: string;
  resolution: string | null;
  createdAt: string;
  updatedAt: string;
  agentName?: string;
  agentEmail?: string;
  agentRole?: string;
  messages?: number;
  unread?: number;
};

type Message = {
  id: number;
  fromUserId: string;
  body: string;
  attachmentUrl: string | null;
  attachment?: ChatAttachment | null;
  createdAt: string;
  senderName: string;
  senderRole: string;
};

const STATUS_TONE: Record<string, "warn" | "default" | "success" | "danger" | "muted"> = {
  OPEN: "warn",
  IN_PROGRESS: "default",
  WAITING_AGENT: "default",
  RESOLVED: "success",
  REJECTED: "danger",
};

/**
 * Support & Requests desk. `embedded` renders it inside the **Lead Submissions**
 * "Support and Request" tab (no page padding, indigo request tag on each row).
 */
export function TicketDesk({ isStaff = false, embedded = false }: { isStaff?: boolean; embedded?: boolean }) {
  /** Live Queue # starts at 40–60 and ticks down 1 per 2–3 min (see lib/request-queue). */
  const [rows, setRows] = useState<Ticket[]>([]);
  const [counts, setCounts] = useState({ open: 0, inProgress: 0, waiting: 0, resolved: 0, rejected: 0, completed: 0, total: 0 });
  const [categories, setCategories] = useState<Array<{ value: string; label: string }>>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [viewer, setViewer] = useState<{ id: string; role?: string; isStaff: boolean } | null>(null);
  // Status changes are exclusive to Admin & Management (staff) roles — the
  // server enforces the same rule on PATCH /api/tickets (requireStaff).
  const canManage = isStaff || Boolean(viewer?.isStaff);
  const isClosed = (s: string) => s === "RESOLVED" || s === "REJECTED";
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState("ALL");
  /**
   * ONE unified Helpdesk. Complaints and support were separate sub-tabs before;
   * they are merged here and distinguished only by the ticket's category. Lead
   * allocation / replacement requests no longer appear in this desk — they live
   * in Lead Submissions -> Lead Requests / Replace Leads.
   */
  const [catFilter, setCatFilter] = useState<string>("ALL");
  const visibleRows = catFilter === "ALL" ? rows : rows.filter((t) => t.category === catFilter);
  const categoryCount = (value: string) => (value === "ALL" ? rows.length : rows.filter((t) => t.category === value).length);

  const [form, setForm] = useState({ category: "GENERAL_SUPPORT", subject: "", details: "" });
  /** Management-only: raise the ticket ON BEHALF OF another user. */
  const [onBehalfOf, setOnBehalfOf] = useState("");
  const [behalfUsers, setBehalfUsers] = useState<Array<{ id: string; name: string; email: string; role: string }>>([]);
  const [behalfQuery, setBehalfQuery] = useState("");
  useEffect(() => {
    if (!open || !canManage || behalfUsers.length > 0) return;
    void fetch("/api/agents", { cache: "no-store" })
      .then(async (r) => (r.ok ? await safeJson(r) : null))
      .then((json: { rows?: Array<{ id: string; name: string; email: string; role: string }> } | null) => {
        setBehalfUsers((json?.rows ?? []).map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role })));
      })
      .catch(() => undefined);
  }, [open, canManage, behalfUsers.length]);
  // attachments → Backblaze B2 (new-ticket proof and chat replies are independent)
  const proofAtt = useAttachmentUpload("TICKET_PROOF");
  const replyAtt = useAttachmentUpload("TICKET_CHAT");

  // active ticket thread
  const [activeId, setActiveId] = useState<number | null>(null);
  const [thread, setThread] = useState<{ ticket: Ticket; messages: Message[] } | null>(null);
  const [reply, setReply] = useState("");
  const [resolutionDraft, setResolutionDraft] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  /** Let the sidebar badge + header counter re-count instantly after any mutation. */
  const pingTickets = () => {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("ags-tickets-changed"));
  };

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/support/tickets?scope=${scope}`);
    if (res.ok) {
      const json = (await safeJson(res)) as {
        rows: Ticket[];
        counts: typeof counts;
        categories: Array<{ value: string; label: string }>;
        statuses: string[];
        viewer: { id: string; role?: string; isStaff: boolean };
      };
      setRows(json.rows ?? []);
      setCounts(json.counts);
      setCategories(json.categories ?? []);
      setStatuses(json.statuses ?? []);
      setViewer(json.viewer);
    }
    setLoading(false);
  }, [scope]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadThread = useCallback(async (id: number) => {
    const res = await fetch(`/api/support/tickets?id=${id}`);
    if (res.ok) setThread(await safeJson(res));
  }, []);

  useEffect(() => {
    if (!activeId) return;
    void loadThread(activeId);
    const stopThread = startPoll(() => loadThread(activeId), { everyMs: 10000, immediate: false, label: "ticket-thread" });
    return () => stopThread();
  }, [activeId, loadThread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.messages.length]);

  async function submit() {
    setBusy(true);
    const res = await fetch("/api/support/tickets", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        proofUrl: proofAtt.pending?.url ?? null,
        // Management/Admin only — the API rejects it for an agent session.
        targetUserId: onBehalfOf || undefined,
      }),
    });
    const json = (await safeJson(res)) as { error?: string; ticket?: Ticket };
    if (res.ok) {
      toast.success(`Help desk ticket created${json.ticket?.ticketNumber ? ` · #${json.ticket.ticketNumber}` : ""}`);
      setOpen(false);
      setForm({ category: form.category, subject: "", details: "" });
      setOnBehalfOf("");
      setBehalfQuery("");
      proofAtt.clear();
      pingTickets();
      await load();
    } else toast.error(json?.error ?? "Could not create ticket");
    setBusy(false);
  }

  async function sendReply() {
    if (!activeId || replyAtt.uploading || (!reply.trim() && !replyAtt.pending)) return;
    setBusy(true);
    const res = await fetch("/api/support/tickets", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: activeId, message: reply.trim(), attachmentUrl: replyAtt.pending?.url ?? null }),
    });
    if (res.ok) {
      setReply("");
      replyAtt.clear();
      pingTickets();
      await loadThread(activeId);
      await load();
    } else {
      const json = (await safeJson(res)) as { error?: string };
      toast.error(json?.error ?? "Could not send");
    }
    setBusy(false);
  }

  /** Remove / Clear Chat — wipes the thread but keeps the ticket for reference. */
  async function clearChat() {
    if (!activeId) return;
    if (!window.confirm("Clear the entire chat history for this ticket? This cannot be undone.")) return;
    setBusy(true);
    const res = await fetch(`/api/support/tickets?id=${activeId}&scope=messages`, { method: "DELETE" });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success("Chat history cleared");
      pingTickets();
      await loadThread(activeId);
      await load();
    } else toast.error(json?.error ?? "Could not clear chat");
    setBusy(false);
  }

  /** Delete a resolved/closed ticket (owner or Admin/Management). */
  async function removeTicket(id?: number) {
    const target = id ?? activeId;
    if (!target) return;
    if (!window.confirm("Delete this resolved ticket and its conversation permanently?")) return;
    setBusy(true);
    const res = await fetch(`/api/support/tickets?id=${target}&scope=ticket`, { method: "DELETE" });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success("Ticket deleted");
      if (target === activeId) {
        setActiveId(null);
        setThread(null);
      }
      pingTickets();
      await load();
    } else toast.error(json?.error ?? "Delete failed");
    setBusy(false);
  }

  /** Admin & Management only: change a ticket's status in place (real-time). */
  async function updateTicketStatus(id: number, status: string) {
    setBusy(true);
    const res = await fetch("/api/support/tickets", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, status }),
    });
    const json = (await safeJson(res)) as { error?: string };
    if (res.ok) {
      toast.success(`Ticket status → ${status.replace(/_/g, " ")}`);
      pingTickets();
      if (activeId === id) await loadThread(id);
      await load();
    } else {
      toast.error(json?.error ?? "Status update failed");
      await load();
    }
    setBusy(false);
  }

  async function updateTicket(patch: Record<string, unknown>) {
    if (!activeId) return;
    setBusy(true);
    const res = await fetch("/api/support/tickets", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: activeId, ...patch }),
    });
    if (res.ok) {
      toast.success("Ticket updated");
      pingTickets();
      await loadThread(activeId);
      await load();
    } else toast.error("Update failed");
    setBusy(false);
  }

  const statusLabel = (s: string) => s.replace(/_/g, " ");

  return (
    <div className={cn("space-y-3", embedded ? "" : "p-3 sm:p-4 lg:p-6")}>
      {/* Completed vs total — clear header counter (e.g. 20 / 50) */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white px-3 py-2.5 shadow-sm">
        <p className="text-sm font-extrabold tracking-tight">
          Completed{" "}
          <span className="text-emerald-700">
            {counts.completed} / {counts.total}
          </span>{" "}
          <span className="font-semibold text-muted-foreground">requests</span>
        </p>
        <div className="h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all"
            style={{ width: `${counts.total ? Math.round((counts.completed / counts.total) * 100) : 0}%` }}
          />
        </div>
        {counts.open + counts.inProgress + counts.waiting > 0 ? (
          <span
            className="inline-flex h-7 items-center gap-1.5 rounded-full bg-rose-600 px-3 text-[10px] font-bold uppercase tracking-wide text-white"
            title="Open + in-progress + waiting tickets"
          >
            Open {counts.open + counts.inProgress + counts.waiting}
          </span>
        ) : null}
        <Badge variant="success">{counts.total ? Math.round((counts.completed / counts.total) * 100) : 0}% done</Badge>
        <span className="text-[11px] text-muted-foreground">
          {counts.resolved} resolved · {counts.open + counts.inProgress + counts.waiting} still open
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <Stat label="Open" value={counts.open} tone="warn" />
        <Stat label="In progress" value={counts.inProgress} tone="info" />
        <Stat label="Awaiting you" value={counts.waiting} tone="default" />
        <Stat label="Resolved" value={counts.resolved} tone="success" />
        <Stat label="Total" value={counts.total} />
      </div>

      <SectionCard
        title="Support & Requests"
        icon={<TicketIcon className="h-3.5 w-3.5" />}
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => void load()}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setForm((f) => ({ ...f, category: categories[0]?.value ?? "GENERAL_SUPPORT" }));
                setOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> New Ticket
            </Button>
          </div>
        }
      >
        {/* Unified Helpdesk — no Requests / Complaints sub-tabs; filter by category instead */}
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">Helpdesk</span>
          {[{ value: "ALL", label: "All" }, ...categories].map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={() => setCatFilter(c.value)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold",
                catFilter === c.value ? "border-indigo-500 bg-indigo-50 text-indigo-700" : "border-slate-200 bg-white text-slate-600",
              )}
            >
              {c.label}
              <span className={cn("ml-1.5 rounded-full px-1.5 py-0.5 text-[9px] font-bold", catFilter === c.value ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-500")}>
                {categoryCount(c.value)}
              </span>
            </button>
          ))}
        </div>

        <div className="mb-2 flex gap-1.5 overflow-x-auto no-scrollbar">
          {["ALL", "OPEN", "IN_PROGRESS", "WAITING_AGENT", "RESOLVED"].map((sc) => (
            <button
              key={sc}
              onClick={() => setScope(sc)}
              className={cn(
                "shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-semibold",
                scope === sc ? "border-blue-500 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-600",
              )}
            >
              {sc === "ALL" ? "All" : statusLabel(sc)}
            </button>
          ))}
        </div>

        {visibleRows.length === 0 && !loading ? (
          <EmptyState title="No helpdesk tickets" hint="General support, complaints, technical issues and payout queries all land in this one queue." icon="🎫" />
        ) : null}

        <div className="space-y-2">
          {visibleRows.map((t) => (
            <div key={t.id} className="rounded-xl border bg-white shadow-sm transition">
              <button onClick={() => setActiveId(t.id)} className="block w-full p-3 text-left active:scale-[0.99]">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-sm font-bold">
                      <span className="font-mono text-[11px] text-blue-700">#{t.ticketNumber}</span>
                      <QueueBadge
                        ticketId={String(t.id)}
                        initialQueueNo={(t as unknown as { initialQueueNo?: number | null }).initialQueueNo}
                        stepMinutes={(t as unknown as { queueStepMinutes?: number | null }).queueStepMinutes}
                        queueOverride={(t as unknown as { queueOverride?: number | null }).queueOverride}
                        createdAt={t.createdAt}
                        canAdjust={canManage}
                      />
                      <span className="truncate">{t.subject}</span>
                      {embedded ? <QueueTypeTag queue="support" label="Support Ticket" /> : null}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">{t.details}</p>
                    {canManage ? (
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        {[t.agentName, t.agentEmail].filter(Boolean).join(" · ")} · {timeAgo(t.createdAt)}
                      </p>
                    ) : (
                      <p className="mt-1 text-[10px] text-muted-foreground">Updated {timeAgo(t.updatedAt)}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant={STATUS_TONE[t.status] ?? "muted"}>{statusLabel(t.status)}</Badge>
                    <span className="text-[10px] text-muted-foreground">
                      {t.messages ?? 0} msg{(t.messages ?? 0) === 1 ? "" : "s"}
                    </span>
                  </div>
                </div>
                {(t.unread ?? 0) > 0 ? (
                  <p className="mt-1.5 inline-block rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold text-white">
                    {t.unread} new reply
                  </p>
                ) : null}
              </button>
              {/* Per-ticket controls: status (Admin & Management only) + delete once resolved/closed */}
              {canManage || isClosed(t.status) || t.leadId ? (
                <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
                  {t.leadId ? <OpenLeadButton leadId={t.leadId} isStaff={canManage} label="Open related lead" /> : null}
                  {canManage ? (
                    <>
                      <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Status</span>
                      <NativeSelect
                        value={t.status}
                        disabled={busy}
                        onChange={(e) => void updateTicketStatus(t.id, e.target.value)}
                        className="h-8 w-auto py-0 text-xs"
                        aria-label={`Change status of ticket ${t.ticketNumber}`}
                      >
                        {(statuses.length ? statuses : ["OPEN", "IN_PROGRESS", "WAITING_AGENT", "RESOLVED", "REJECTED"]).map((s) => (
                          <option key={s} value={s}>
                            {statusLabel(s)}
                          </option>
                        ))}
                      </NativeSelect>
                    </>
                  ) : null}
                  {isClosed(t.status) ? (
                    <Button
                      size="sm"
                      variant="destructive"
                      className="ml-auto h-8"
                      disabled={busy}
                      onClick={() => void removeTicket(t.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete ticket
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </SectionCard>

      {/* ---------- new ticket sheet ---------- */}
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title="Raise a Complaint / Request"
        description="A unique ticket number is generated automatically and routed to Admin, HR and Manager."
        footer={
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button className="flex-1" disabled={busy || form.subject.trim().length < 4 || form.details.trim().length < 10} onClick={() => void submit()}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <TicketIcon className="h-4 w-4" />} Submit ticket
            </Button>
          </div>
        }
      >
        <div className="space-y-2">
          {/* Management/Admin only: raise this help-desk request on another user's behalf. */}
          {canManage ? (
            <div className="space-y-1 rounded-xl border border-violet-200 bg-violet-50/60 p-2.5">
              <Label htmlFor="on-behalf">Raise on behalf of (management only)</Label>
              <Input
                value={behalfQuery}
                onChange={(e) => setBehalfQuery(e.target.value)}
                placeholder="Search a user by name or email…"
                className="h-9 text-xs"
                aria-label="Search users"
              />
              <NativeSelect id="on-behalf" value={onBehalfOf} onChange={(e) => setOnBehalfOf(e.target.value)} className="mt-1">
                <option value="">— for myself (default) —</option>
                {behalfUsers
                  .filter((u) => {
                    const q = behalfQuery.trim().toLowerCase();
                    return !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
                  })
                  .slice(0, 80)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} · {u.email} ({u.role})
                    </option>
                  ))}
              </NativeSelect>
              <p className="text-[10px] text-violet-800/80">
                {onBehalfOf
                  ? "The ticket is created in this user's queue; your name is recorded as the author."
                  : "Leave empty to file the request for yourself."}
              </p>
            </div>
          ) : null}

          <div className="space-y-1">
            <Label>Category *</Label>
            <NativeSelect value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {categories.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </NativeSelect>
          </div>
          <div className="space-y-1">
            <Label>Subject *</Label>
            <Input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Cannot access my leads" />
          </div>
          <div className="space-y-1">
            <Label>Issue details *</Label>
            <Textarea
              value={form.details}
              onChange={(e) => setForm({ ...form, details: e.target.value })}
              placeholder="Since this morning my Call back bucket shows empty but I still have 12 leads pending…"
            />
          </div>
          <div className="space-y-1">
            <Label>Attachment / proof (optional)</Label>
            <AttachButton att={proofAtt} label={proofAtt.pending ? "Replace file" : "Attach screenshot / file"} className="w-full" />
            <AttachmentChip att={proofAtt} />
          </div>
        </div>
      </Sheet>

      {/* ---------- ticket thread ---------- */}
      <Sheet
        open={Boolean(activeId)}
        onOpenChange={(v) => !v && setActiveId(null)}
        title={thread ? `#${thread.ticket.ticketNumber} — ${thread.ticket.subject}` : "Ticket"}
        description={
          thread
            ? `${thread.ticket.category.replace(/_/g, " ")} · opened ${dateTime(thread.ticket.createdAt)}`
            : ""
        }
        footer={
          <div className="space-y-2">
            <AttachmentChip att={replyAtt} />
            <div className="flex items-center gap-2">
              <AttachButton att={replyAtt} iconOnly label="Attach image, PDF or document" disabled={busy} />
              <Input
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendReply();
                }}
                onPaste={(e) => {
                  // paste a screenshot straight into the chat
                  const f = Array.from(e.clipboardData.files)[0];
                  if (f) {
                    e.preventDefault();
                    void replyAtt.attach(f);
                  }
                }}
                placeholder={canManage ? "Reply to the agent…" : "Add more detail…"}
              />
              <Button
                size="icon"
                disabled={busy || replyAtt.uploading || (!reply.trim() && !replyAtt.pending)}
                onClick={() => void sendReply()}
                aria-label="Send"
              >
                <Send className="h-4 w-4" />
              </Button>
            </div>
          </div>
        }
      >
        {thread ? (
          <div className="space-y-3">
            {/* ticket meta */}
            <div className="rounded-xl border p-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant={STATUS_TONE[thread.ticket.status] ?? "muted"}>{statusLabel(thread.ticket.status)}</Badge>
                <Badge variant="outline">{thread.ticket.priority}</Badge>
                <QueueBadge
                  ticketId={String(thread.ticket.id)}
                  initialQueueNo={(thread.ticket as unknown as { initialQueueNo?: number | null }).initialQueueNo}
                  stepMinutes={(thread.ticket as unknown as { queueStepMinutes?: number | null }).queueStepMinutes}
                  queueOverride={(thread.ticket as unknown as { queueOverride?: number | null }).queueOverride}
                  createdAt={thread.ticket.createdAt}
                  size="md"
                  canAdjust={canManage}
                />
                <span className="text-[10px] text-muted-foreground">by {thread.ticket.agentName}</span>
              </div>
              <p className="mt-1.5 text-xs">{thread.ticket.details}</p>
              {thread.ticket.leadId ? (
                <span className="mt-1.5 block">
                  <OpenLeadButton leadId={thread.ticket.leadId} isStaff={canManage} label="Open related lead" />
                </span>
              ) : null}
              {thread.ticket.proof ? (
                <AttachmentPreview attachment={thread.ticket.proof} />
              ) : thread.ticket.proofUrl ? (
                <SecureLink href={thread.ticket.proofUrl} className="mt-1 inline-block text-[11px] text-blue-600 underline">
                  View attachment
                </SecureLink>
              ) : null}
            </div>

            {/* Management-only private notes & commands (never rendered for agents). */}
            <ManagementNotesPanel entityType="helpdesk" entityId={thread.ticket.id} compact />

            {/* Management controls — Admin & Management (staff) only.
                Status applies INSTANTLY on select (no separate Update click). */}
            {canManage ? (
              <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50/60 p-2.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-blue-800">Management controls</p>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label>Status (applies instantly)</Label>
                    <NativeSelect
                      value={thread.ticket.status}
                      disabled={busy}
                      onChange={(e) => void updateTicketStatus(thread.ticket.id, e.target.value)}
                    >
                      {(statuses.length ? statuses : ["OPEN", "IN_PROGRESS", "WAITING_AGENT", "RESOLVED", "REJECTED"]).map((s) => (
                        <option key={s} value={s}>
                          {statusLabel(s)}
                        </option>
                      ))}
                    </NativeSelect>
                  </div>
                  <div className="space-y-1">
                    <Label>Resolution note</Label>
                    <Input value={resolutionDraft} onChange={(e) => setResolutionDraft(e.target.value)} placeholder="Fixed and verified" />
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full"
                  disabled={busy || !resolutionDraft.trim()}
                  onClick={() => void updateTicket({ resolution: resolutionDraft })}
                >
                  <RefreshCcw className="h-4 w-4" /> Save resolution note
                </Button>
                <Button size="sm" variant="outline" className="w-full" disabled={busy} onClick={() => void clearChat()}>
                  <Eraser className="h-4 w-4" /> Remove / Clear Chat
                </Button>
              </div>
            ) : null}

            {/* Delete — available once resolved/closed, for owner or management */}
            {isClosed(thread.ticket.status) ? (
              <Button size="sm" variant="destructive" className="w-full" disabled={busy} onClick={() => void removeTicket()}>
                <Trash2 className="h-4 w-4" /> Delete this resolved ticket
              </Button>
            ) : null}

            {/* private 1-on-1 thread */}
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <MessageSquare className="h-3.5 w-3.5" /> Private conversation (agent &amp; officials only)
              </p>
              <div className="max-h-[40vh] space-y-2 overflow-y-auto rounded-xl bg-slate-50 p-2.5 thin-scroll">
                {thread.messages.map((m) => {
                  const mine = m.fromUserId === viewer?.id;
                  return (
                    <div key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
                      <div
                        className={cn(
                          "max-w-[82%] rounded-2xl px-3 py-2 text-xs shadow-sm",
                          mine ? "bg-blue-600 text-white" : "bg-white text-slate-800",
                        )}
                      >
                        <p className={cn("text-[9px] font-semibold uppercase", mine ? "text-blue-100" : "text-slate-400")}>
                          {m.senderName} · {m.senderRole}
                        </p>
                        {m.attachment && /^(📎 Attachment|\(attachment\))$/.test(m.body) ? null : (
                          <p className="mt-0.5 whitespace-pre-wrap">{m.body}</p>
                        )}
                        {m.attachment ? (
                          <AttachmentPreview attachment={m.attachment} />
                        ) : m.attachmentUrl ? (
                          <SecureLink
                            href={m.attachmentUrl}
                            className={cn("mt-1 block underline", mine ? "text-blue-100" : "text-blue-600")}
                          >
                            attachment
                          </SecureLink>
                        ) : null}
                        <p className={cn("mt-1 text-[9px]", mine ? "text-blue-100" : "text-muted-foreground")}>{timeAgo(m.createdAt)}</p>
                      </div>
                    </div>
                  );
                })}
                <div ref={endRef} />
              </div>
            </div>

            <div className="space-y-1">
              <Button variant="outline" size="sm" className="w-full" onClick={() => void clearChat()} disabled={busy}>
                <Eraser className="h-4 w-4" /> Remove / Clear Chat
              </Button>
            </div>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
