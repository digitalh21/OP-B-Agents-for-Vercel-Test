"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Calendar, CheckCircle2, ChevronRight, Clock, Lightbulb, Loader2, Map as MapIcon, MessageSquare, Paperclip, Plus, RefreshCw, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Input, Label, NativeSelect, Textarea } from "@/components/ui/field";
import { Dialog, DialogContent, Sheet } from "@/components/ui/dialog";
import { cn, dateTime, timeAgo } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

type Attachment = { name: string; url: string; type?: string };
type StatusHistory = { from: string | null; to: string; by: string; byId?: string; at: string };
type RoadmapItem = {
  id: number; title: string; description: string | null; category: string; status: "draft" | "planned" | "under_development" | "completed"; isPublished: boolean; sortOrder: number; sourceRequestId: number | null; releaseDate?: string | null; attachments?: Attachment[]; statusHistory?: StatusHistory[]; createdByName: string | null; completedAt: string | null; createdAt: string; updatedAt: string;
};
type RoadmapRequest = {
  id: number; title: string; description: string | null; category: string; status: "pending" | "approved" | "rejected"; releaseDate?: string | null; attachments?: Attachment[]; statusHistory?: StatusHistory[]; requestedByName: string | null; requestedByRole: string | null; promotedItemId: number | null; createdAt: string; updatedAt?: string;
};
type CommentRow = { id: number; entityType: string; entityId: number; userName: string | null; userRole: string | null; body: string; attachmentUrl: string | null; attachmentName: string | null; attachmentType: string | null; createdAt: string };

const STATUS_COLS: Array<{ key: RoadmapItem["status"]; label: string; icon: typeof Clock; tone: string }> = [
  { key: "draft" as any, label: "Draft", icon: Clock, tone: "border-slate-200 bg-slate-50 text-slate-700" },
  { key: "planned", label: "Planned Features", icon: Lightbulb, tone: "border-sky-200 bg-sky-50 text-sky-700" },
  { key: "under_development", label: "Under Development", icon: Clock, tone: "border-amber-200 bg-amber-50 text-amber-700" },
  { key: "completed", label: "Completed", icon: CheckCircle2, tone: "border-emerald-200 bg-emerald-50 text-emerald-700" },
];

function isImage(url?: string | null, type?: string | null) {
  return (type ?? "").startsWith("image/") || /\.(png|jpe?g|gif|webp|svg)$/i.test(String(url ?? ""));
}

export function RoadmapPage() {
  const [tab, setTab] = useState<"roadmap" | "requests">("roadmap");
  const [items, setItems] = useState<RoadmapItem[]>([]);
  const [requests, setRequests] = useState<RoadmapRequest[]>([]);
  const [viewer, setViewer] = useState<{ isStaff: boolean; role: string; id?: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [openNew, setOpenNew] = useState(false);
  const [newReq, setNewReq] = useState({ title: "", description: "", category: "Feature", releaseDate: "" });
  const [newItem, setNewItem] = useState({ title: "", description: "", category: "Feature", status: "planned" as RoadmapItem["status"], releaseDate: "" });
  const [detail, setDetail] = useState<{ type: "item" | "request"; id: number } | null>(null);
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [commentFileUrl, setCommentFileUrl] = useState("");
  const [commentFileName, setCommentFileName] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/roadmap", { cache: "no-store" });
      const json = await safeJson(res);
      if (res.ok) {
        setItems(json.items ?? []);
        setRequests(json.requests ?? []);
        setViewer(json.viewer ?? null);
      }
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const loadComments = useCallback(async (entityType: string, entityId: number) => {
    setCommentsLoading(true);
    try {
      const res = await fetch(`/api/roadmap?entityType=${encodeURIComponent(entityType)}&entityId=${entityId}`, { cache: "no-store" });
      const json = await safeJson(res);
      if (res.ok) setComments(json.comments ?? []);
    } finally { setCommentsLoading(false); }
  }, []);

  useEffect(() => {
    if (detail) void loadComments(detail.type, detail.id);
    else setComments([]);
  }, [detail, loadComments]);

  const byStatus = useMemo(() => ({
    draft: items.filter((i) => i.status === "draft"),
    planned: items.filter((i) => i.status === "planned"),
    under_development: items.filter((i) => i.status === "under_development"),
    completed: items.filter((i) => i.status === "completed"),
  }), [items]);

  const pendingRequests = requests.filter((r) => r.status === "pending");
  const selectedItem = detail?.type === "item" ? items.find((i) => i.id === detail.id) ?? null : null;
  const selectedRequest = detail?.type === "request" ? requests.find((r) => r.id === detail.id) ?? null : null;

  async function submitRequest() {
    if (newReq.title.trim().length < 3) return toast.error("Title must be at least 3 characters");
    setBusy(true);
    try {
      const res = await fetch("/api/roadmap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "request", ...newReq }) });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success("Request submitted to the queue");
      setNewReq({ title: "", description: "", category: "Feature", releaseDate: "" });
      setOpenNew(false);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function createItem() {
    if (newItem.title.trim().length < 3) return toast.error("Title must be at least 3 characters");
    setBusy(true);
    try {
      const res = await fetch("/api/roadmap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "item", ...newItem }) });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success("Roadmap item added");
      setNewItem({ title: "", description: "", category: "Feature", status: "planned", releaseDate: "" });
      setOpenNew(false);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function promote(requestId: number, status: RoadmapItem["status"]) {
    setBusy(true);
    try {
      const res = await fetch("/api/roadmap", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "promote", requestId, status }) });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success("Added to roadmap");
      setDetail(null);
      await load();
      setTab("roadmap");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function updateItem(id: number, patch: Partial<RoadmapItem> & { releaseDate?: string | null }) {
    setBusy(true);
    try {
      const res = await fetch("/api/roadmap", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "update_item", id, ...patch }) });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success("Roadmap updated");
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function removeItem(itemId: number) {
    setBusy(true);
    try {
      const res = await fetch(`/api/roadmap?itemId=${itemId}`, { method: "DELETE" });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success("Removed");
      setDetail(null);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function rejectRequest(requestId: number) {
    setBusy(true);
    try {
      const res = await fetch("/api/roadmap", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reject_request", requestId }) });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success("Request rejected");
      setDetail(null);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function uploadAttachment(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", "ROADMAP");
    const res = await fetch("/api/upload", { method: "POST", body: fd });
    const json = await safeJson(res);
    if (!res.ok) throw new Error(json?.error ?? "Upload failed");
    return { url: String(json.url ?? json.previewUrl ?? ""), name: file.name, type: file.type };
  }

  async function addAttachmentToEntity(entityType: "item" | "request", entityId: number, current: Attachment[]) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setBusy(true);
      try {
        const att = await uploadAttachment(file);
        if (!att.url) throw new Error("Upload did not return a URL");
        const next = [...(current ?? []), att];
        if (entityType === "item") await updateItem(entityId, { attachments: next as any });
        else {
          const res = await fetch("/api/roadmap", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "update_request", requestId: entityId, attachments: next }) });
          const json = await safeJson(res);
          if (!res.ok) throw new Error(json?.error ?? "Failed");
          await load();
        }
        toast.success("Attachment added");
      } catch (e) { toast.error(e instanceof Error ? e.message : "Upload failed"); } finally { setBusy(false); }
    };
    input.click();
  }

  async function postComment() {
    if (!detail) return;
    if (!commentText.trim() && !commentFileUrl) return toast.error("Write a message or attach a file");
    setBusy(true);
    try {
      const res = await fetch("/api/roadmap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "comment", entityType: detail.type, entityId: detail.id, body: commentText, attachmentUrl: commentFileUrl || undefined, attachmentName: commentFileName || undefined, attachmentType: isImage(commentFileUrl) ? "image" : "file" }) });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      setCommentText("");
      setCommentFileUrl("");
      setCommentFileName("");
      await loadComments(detail.type, detail.id);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function attachCommentFile() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      setBusy(true);
      try {
        const att = await uploadAttachment(file);
        setCommentFileUrl(att.url);
        setCommentFileName(att.name);
        toast.success("Attachment ready");
      } catch (e) { toast.error(e instanceof Error ? e.message : "Upload failed"); } finally { setBusy(false); }
    };
    input.click();
  }

  const detailTitle = selectedItem?.title ?? selectedRequest?.title ?? "";
  const detailDesc = selectedItem?.description ?? selectedRequest?.description ?? "";
  const detailAttachments = (selectedItem?.attachments ?? selectedRequest?.attachments ?? []) as Attachment[];
  const detailHistory = (selectedItem?.statusHistory ?? selectedRequest?.statusHistory ?? []) as StatusHistory[];
  const detailRelease = selectedItem?.releaseDate ?? selectedRequest?.releaseDate ?? null;
  const detailCreated = selectedItem?.createdAt ?? selectedRequest?.createdAt;
  const detailCompleted = selectedItem?.completedAt ?? null;

  return (
    <div className="space-y-4 p-3 sm:p-4 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl"><MapIcon className="h-6 w-6 text-blue-600" /> Roadmap</h1>
          <p className="mt-1 text-sm text-slate-500">Product direction, feature progress, and your requests.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="gap-2 rounded-xl" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Refresh</Button>
          <Button className="gap-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700" onClick={() => setOpenNew(true)}><Plus className="h-4 w-4" /> {tab === "requests" || !viewer?.isStaff ? "Request Feature" : "Add Roadmap Item"}</Button>
        </div>
      </div>

      <div className="rounded-2xl bg-slate-100 p-1.5">
        <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
          {([
            ["roadmap", "Roadmap"],
            ["requests", `Requests Queue${viewer?.isStaff ? ` (${pendingRequests.length})` : ""}`],
          ] as const).map(([key, label]) => (
            <button key={key} onClick={() => setTab(key)} className={cn("min-h-[44px] rounded-xl px-4 py-2.5 text-sm font-semibold transition", tab === key ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-900")}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "roadmap" ? (
        <div className={cn("grid grid-cols-1 gap-4", viewer?.isStaff ? "lg:grid-cols-4" : "lg:grid-cols-3")}>
          {STATUS_COLS.filter((c) => viewer?.isStaff || c.key !== ("draft" as any)).map((col) => {
            const Icon = col.icon;
            const list = byStatus[col.key];
            return (
              <div key={col.key} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className={cn("inline-flex h-8 w-8 items-center justify-center rounded-lg border", col.tone)}><Icon className="h-4 w-4" /></span>
                    <p className="text-sm font-bold text-slate-900">{col.label}</p>
                  </div>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{list.length}</span>
                </div>
                <div className="space-y-2 p-3">
                  {list.length === 0 ? <p className="rounded-xl border border-dashed p-6 text-center text-xs text-slate-500">Nothing here yet.</p> : null}
                  {list.map((item) => (
                    <button key={item.id} type="button" onClick={() => setDetail({ type: "item", id: item.id })} className="w-full rounded-xl border border-slate-200 bg-slate-50/50 p-3 text-left transition hover:border-blue-200 hover:bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-slate-900">{item.title}</p>
                          <p className="mt-0.5 text-[10px] text-slate-500">{item.category}{item.releaseDate ? ` · Release ${new Date(item.releaseDate).toLocaleDateString()}` : ""}</p>
                        </div>
                        <Badge variant={item.status === "completed" ? "success" : item.status === "under_development" ? "warn" : "default"}>{item.status === "under_development" ? "In progress" : item.status}</Badge>
                      </div>
                      {item.description ? <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-slate-600">{item.description}</p> : null}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3 sm:px-5">
            <p className="text-sm font-bold text-slate-900">Requests Queue</p>
            <p className="text-xs text-slate-500">Feature requests land here first. Management reviews and adds them to the roadmap.</p>
          </div>
          <div className="space-y-2 p-3 sm:p-4">
            {pendingRequests.length === 0 ? <EmptyState title="No pending requests" hint="New feature requests will appear here for review." icon="💡" /> : null}
            {pendingRequests.map((r) => (
              <button key={r.id} type="button" onClick={() => setDetail({ type: "request", id: r.id })} className="w-full rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-blue-200">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{r.title}</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">{r.category} · {r.requestedByName ?? "User"} ({r.requestedByRole ?? "—"}) · {timeAgo(r.createdAt)}</p>
                  </div>
                  <Badge variant="warn">pending</Badge>
                </div>
                {r.description ? <p className="mt-2 line-clamp-2 text-[12px] leading-relaxed text-slate-600">{r.description}</p> : null}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Detail popup */}
      <Dialog open={Boolean(detail)} onOpenChange={(v) => !v && setDetail(null)}>
        <DialogContent className="sm:max-w-2xl">
          {detail ? (
            <div className="max-h-[85dvh] overflow-y-auto p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-lg font-extrabold text-slate-900">{detailTitle}</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {detail?.type === "item" ? "Roadmap item" : "Feature request"} · Created {detailCreated ? dateTime(detailCreated) : "—"}
                  </p>
                </div>
              </div>

              <div className="mt-4 space-y-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Description</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{detailDesc || "No description."}</p>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border bg-slate-50 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Expected Release Date</p>
                    {viewer?.isStaff && detail.type === "item" && selectedItem ? (
                      <Input type="date" className="mt-1" value={selectedItem.releaseDate ? String(selectedItem.releaseDate).slice(0,10) : ""} onChange={(e) => void updateItem(selectedItem.id, { releaseDate: e.target.value || null })} />
                    ) : (
                      <p className="mt-1 text-sm font-medium text-slate-900">{detailRelease ? new Date(detailRelease).toLocaleDateString() : "Not set"}</p>
                    )}
                  </div>
                  <div className="rounded-xl border bg-slate-50 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Status</p>
                    <p className="mt-1 text-sm font-medium text-slate-900">{selectedItem?.status ?? selectedRequest?.status ?? "—"}</p>
                    {selectedItem?.completedAt ? <p className="mt-1 text-[11px] text-emerald-700">Completed at {dateTime(selectedItem.completedAt)}</p> : null}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Attachments</p>
                    {viewer?.isStaff ? <Button size="xs" variant="outline" onClick={() => void addAttachmentToEntity(detail.type, detail.id, detailAttachments)} disabled={busy}><Paperclip className="h-3 w-3" /> Add</Button> : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {detailAttachments.length === 0 ? <p className="text-xs text-slate-500">No attachments.</p> : null}
                    {detailAttachments.map((a, i) => (
                      <a key={i} href={a.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-xs text-blue-700 hover:bg-blue-50">
                        {isImage(a.url, a.type) ? <img src={a.url} alt={a.name} className="h-10 w-10 rounded object-cover" /> : <Paperclip className="h-4 w-4" />}
                        <span className="max-w-[180px] truncate">{a.name}</span>
                      </a>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">Status History &amp; Timestamps</p>
                  <div className="mt-2 space-y-2">
                    <div className="rounded-lg border-l-2 border-blue-300 bg-blue-50/50 px-3 py-2 text-[11px] text-slate-700">
                      <p className="font-semibold">Created / Requested</p>
                      <p className="text-slate-500">{detailCreated ? dateTime(detailCreated) : "—"}</p>
                    </div>
                    {detailHistory.map((h, i) => (
                      <div key={i} className="rounded-lg border-l-2 border-slate-300 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                        <p className="font-semibold">{String(h.from ?? "—")} → {String(h.to)}</p>
                        <p className="text-slate-500">{h.by} · {h.at ? dateTime(h.at) : "—"}</p>
                      </div>
                    ))}
                    {detailCompleted ? (
                      <div className="rounded-lg border-l-2 border-emerald-300 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">
                        <p className="font-semibold">Completed</p>
                        <p>{dateTime(detailCompleted)}</p>
                      </div>
                    ) : null}
                  </div>
                </div>

                {viewer?.isStaff && detail.type === "request" && selectedRequest?.status === "pending" ? (
                  <div className="flex flex-wrap gap-2 border-t pt-3">
                    <Button size="sm" className="gap-1.5 bg-blue-600 text-white hover:bg-blue-700" disabled={busy} onClick={() => void promote(selectedRequest!.id, "planned")}><ChevronRight className="h-3.5 w-3.5" /> Add to Roadmap (Planned)</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void promote(selectedRequest!.id, "under_development")}>Add as In Dev</Button>
                    <Button size="sm" variant="ghost" className="text-rose-600" disabled={busy} onClick={() => void rejectRequest(selectedRequest!.id)}>Reject</Button>
                  </div>
                ) : null}

                {viewer?.isStaff && detail.type === "item" && selectedItem ? (
                  <div className="flex flex-wrap gap-2 border-t pt-3">
                    {selectedItem.status !== ("draft" as any) ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void updateItem(selectedItem.id, { status: "draft" as any })}>Draft</Button> : null}
                    {selectedItem.status !== "planned" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void updateItem(selectedItem.id, { status: "planned" })}>Planned</Button> : null}
                    {selectedItem.status !== "under_development" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void updateItem(selectedItem.id, { status: "under_development" })}>In Dev</Button> : null}
                    {selectedItem.status !== "completed" ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void updateItem(selectedItem.id, { status: "completed" })}>Complete</Button> : null}
                    <Button size="sm" variant="ghost" className="text-rose-600" disabled={busy} onClick={() => void removeItem(selectedItem.id)}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                ) : null}

                <div className="border-t pt-4">
                  <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-slate-500"><MessageSquare className="h-3.5 w-3.5" /> Discussion</p>
                  <div className="mt-2 space-y-2">
                    {commentsLoading ? <p className="text-xs text-slate-500">Loading comments…</p> : null}
                    {!commentsLoading && comments.length === 0 ? <p className="text-xs text-slate-500">No comments yet.</p> : null}
                    {comments.map((c) => (
                      <div key={c.id} className="rounded-xl border bg-slate-50 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-slate-900">{c.userName ?? "User"} <span className="font-normal text-slate-500">({c.userRole ?? "—"})</span></p>
                          <p className="text-[10px] text-slate-500">{timeAgo(c.createdAt)}</p>
                        </div>
                        {c.body ? <p className="mt-1 whitespace-pre-wrap text-[12px] text-slate-700">{c.body}</p> : null}
                        {c.attachmentUrl ? (
                          isImage(c.attachmentUrl, c.attachmentType) ? <a href={c.attachmentUrl} target="_blank" rel="noreferrer"><img src={c.attachmentUrl} alt={c.attachmentName ?? "attachment"} className="mt-2 max-h-48 rounded-lg border object-contain" /></a>
                          : <a href={c.attachmentUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-xs text-blue-700 underline"><Paperclip className="h-3 w-3" />{c.attachmentName ?? "Attachment"}</a>
                        ) : null}
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 space-y-2">
                    <Textarea rows={3} value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="Write a reply..." />
                    <div className="flex flex-wrap items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => void attachCommentFile()} disabled={busy}><Paperclip className="h-3.5 w-3.5" /> Attach</Button>
                      {commentFileUrl ? <span className="text-[11px] text-slate-600 truncate max-w-[220px]">{commentFileName || "Attachment ready"}</span> : null}
                      <div className="flex-1" />
                      <Button size="sm" className="gap-1.5 bg-blue-600 text-white hover:bg-blue-700" disabled={busy} onClick={() => void postComment()}><Send className="h-3.5 w-3.5" /> Send</Button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Sheet open={openNew} onOpenChange={setOpenNew} title={viewer?.isStaff && tab === "roadmap" ? "Add Roadmap Item" : "Request a Feature"} description={viewer?.isStaff && tab === "roadmap" ? "Publish an item directly to the roadmap." : "Your request will go to the management queue for review."}>
        <div className="space-y-3 p-4">
          <div className="space-y-1"><Label>Title *</Label><Input value={viewer?.isStaff && tab === "roadmap" ? newItem.title : newReq.title} onChange={(e) => viewer?.isStaff && tab === "roadmap" ? setNewItem((p) => ({ ...p, title: e.target.value })) : setNewReq((p) => ({ ...p, title: e.target.value }))} placeholder="Feature title" /></div>
          <div className="space-y-1"><Label>Category</Label>
            <NativeSelect value={viewer?.isStaff && tab === "roadmap" ? newItem.category : newReq.category} onChange={(e) => viewer?.isStaff && tab === "roadmap" ? setNewItem((p) => ({ ...p, category: e.target.value })) : setNewReq((p) => ({ ...p, category: e.target.value }))}>
              {["Feature","Improvement","Integration","UX","Performance","Bug Fix"].map((c) => <option key={c} value={c}>{c}</option>)}
            </NativeSelect>
          </div>
          {viewer?.isStaff && tab === "roadmap" ? (
            <div className="space-y-1"><Label>Status</Label>
              <NativeSelect value={newItem.status} onChange={(e) => setNewItem((p) => ({ ...p, status: e.target.value as RoadmapItem["status"] }))}>
                <option value="draft">Draft</option>
                <option value="planned">Planned Features</option>
                <option value="under_development">Under Development</option>
                <option value="completed">Completed</option>
              </NativeSelect>
            </div>
          ) : null}
          <div className="space-y-1"><Label>Expected Release Date</Label><Input type="date" value={viewer?.isStaff && tab === "roadmap" ? newItem.releaseDate : newReq.releaseDate} onChange={(e) => viewer?.isStaff && tab === "roadmap" ? setNewItem((p) => ({ ...p, releaseDate: e.target.value })) : setNewReq((p) => ({ ...p, releaseDate: e.target.value }))} /></div>
          <div className="space-y-1"><Label>Description</Label><Textarea rows={4} value={viewer?.isStaff && tab === "roadmap" ? newItem.description : newReq.description} onChange={(e) => viewer?.isStaff && tab === "roadmap" ? setNewItem((p) => ({ ...p, description: e.target.value })) : setNewReq((p) => ({ ...p, description: e.target.value }))} placeholder="Describe the feature or request" /></div>
          <Button className="w-full gap-2 bg-blue-600 text-white hover:bg-blue-700" disabled={busy} onClick={() => void (viewer?.isStaff && tab === "roadmap" ? createItem() : submitRequest())}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {viewer?.isStaff && tab === "roadmap" ? "Add to Roadmap" : "Submit Request"}
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
