"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { safeJson } from "@/lib/safe-json";

type Props = {
  leadId: number | null;
  leadCode?: string | null;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onSaved?: () => void;
};

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") {
    try { return JSON.stringify(v); } catch { return String(v); }
  }
  return String(v);
}

export function LeadQuickResearchModal({ leadId, leadCode, open, onOpenChange, onSaved }: Props) {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<any>(null);
  const [form, setForm] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    let alive = true;
    async function load() {
      if (!leadId && !leadCode) return;
      setLoading(true);
      setError(null);
      try {
        let json: any = null;
        if (leadId) {
          const res = await fetch(`/api/leads/${leadId}`, { cache: "no-store" });
          json = await safeJson(res);
          if (!res.ok) throw new Error(json?.error ?? `Failed (${res.status})`);
        } else {
          // fallback by code
          const res = await fetch(`/api/leads?leadCode=${encodeURIComponent(String(leadCode ?? ""))}&limit=1`, { cache: "no-store" });
          json = await safeJson(res);
          if (!res.ok) throw new Error(json?.error ?? `Failed (${res.status})`);
          const row = Array.isArray(json?.rows) ? json.rows[0] : null;
          if (row?.id) {
            const res2 = await fetch(`/api/leads/${row.id}`, { cache: "no-store" });
            json = await safeJson(res2);
          } else {
            json = { lead: row };
          }
        }
        if (!alive) return;
        setPayload(json);
        const lead = (json?.lead ?? json?.row ?? json) as Record<string, any>;
        setForm({
          businessName: String(lead.businessName ?? lead.title ?? ""),
          title: String(lead.title ?? lead.businessName ?? ""),
          contactName: String(lead.contactName ?? ""),
          phone: String(lead.phone ?? lead.phoneNormalized ?? ""),
          email: String(lead.email ?? ""),
          website: String(lead.website ?? lead.websiteUrl ?? ""),
          city: String(lead.city ?? lead.cityKeyword ?? ""),
          address: String(lead.address ?? ""),
          nicheCategory: String(lead.nicheCategory ?? lead.categoryName ?? lead.nicheName ?? ""),
          status: String(lead.status ?? ""),
          leadStatus: String(lead.leadStatus ?? ""),
          callStatus: String(lead.callStatus ?? ""),
          pipelineStatus: String(lead.pipelineStatus ?? ""),
          notes: String(lead.notes ?? ""),
        });
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Could not load lead");
      } finally {
        if (alive) setLoading(false);
      }
    }
    void load();
    return () => { alive = false; };
  }, [open, leadId, leadCode]);

  const lead = (payload?.lead ?? payload?.row ?? payload ?? {}) as Record<string, any>;
  const resolvedId = Number(lead.id ?? leadId ?? 0) || null;
  const history = Array.isArray(payload?.history) ? payload.history : [];
  const logs = Array.isArray(payload?.logs) ? payload.logs : [];

  const allFields = useMemo(() => {
    const entries = Object.entries(lead).filter(([k]) => !["id"].includes(k));
    entries.sort(([a], [b]) => a.localeCompare(b));
    return entries;
  }, [lead]);

  async function save() {
    if (!resolvedId) return toast.error("Lead not found");
    setSaving(true);
    try {
      const res = await fetch(`/api/leads/${resolvedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", ...form }),
      });
      const json = await safeJson(res);
      if (!res.ok) throw new Error((json as any)?.error ?? `Save failed (${res.status})`);
      toast.success("Lead updated");
      onSaved?.();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const set = (k: string, v: string) => setForm((p) => ({ ...p, [k]: v }));

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="Research / Edit Lead"
      description={resolvedId ? `${String(lead.businessName ?? lead.title ?? "Lead")} · ${String(lead.leadCode ?? leadCode ?? `#${resolvedId}`)}` : "Lead details"}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <div>
            {resolvedId ? (
              <a
                href={`/lead-sheet?leadId=${encodeURIComponent(String(resolvedId))}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100"
              >
                Open Full Lead <ExternalLink className="h-3.5 w-3.5" />
              </a>
            ) : null}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button size="sm" onClick={() => void save()} disabled={saving || loading || !resolvedId}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Save changes
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4 p-4">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading full lead record…</div>
        ) : error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label>Business Name</Label><Input value={form.businessName ?? ""} onChange={(e) => set("businessName", e.target.value)} /></div>
              <div className="space-y-1"><Label>Title</Label><Input value={form.title ?? ""} onChange={(e) => set("title", e.target.value)} /></div>
              <div className="space-y-1"><Label>Contact Name</Label><Input value={form.contactName ?? ""} onChange={(e) => set("contactName", e.target.value)} /></div>
              <div className="space-y-1"><Label>Phone</Label><Input value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} /></div>
              <div className="space-y-1"><Label>Email</Label><Input value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} /></div>
              <div className="space-y-1"><Label>Website</Label><Input value={form.website ?? ""} onChange={(e) => set("website", e.target.value)} /></div>
              <div className="space-y-1"><Label>City / Keyword</Label><Input value={form.city ?? ""} onChange={(e) => set("city", e.target.value)} /></div>
              <div className="space-y-1"><Label>Niche / Category</Label><Input value={form.nicheCategory ?? ""} onChange={(e) => set("nicheCategory", e.target.value)} /></div>
              <div className="space-y-1"><Label>Status</Label><Input value={form.status ?? ""} onChange={(e) => set("status", e.target.value)} /></div>
              <div className="space-y-1"><Label>Lead Status</Label><Input value={form.leadStatus ?? ""} onChange={(e) => set("leadStatus", e.target.value)} /></div>
              <div className="space-y-1"><Label>Call Status</Label><Input value={form.callStatus ?? ""} onChange={(e) => set("callStatus", e.target.value)} /></div>
              <div className="space-y-1"><Label>Pipeline Status</Label><Input value={form.pipelineStatus ?? ""} onChange={(e) => set("pipelineStatus", e.target.value)} /></div>
            </div>
            <div className="space-y-1"><Label>Address</Label><Input value={form.address ?? ""} onChange={(e) => set("address", e.target.value)} /></div>
            <div className="space-y-1"><Label>Notes</Label><Textarea rows={3} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} /></div>

            <div className="rounded-xl border bg-white">
              <div className="border-b bg-slate-50 px-3 py-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">All Lead Fields (live from Supabase)</p>
              </div>
              <div className="grid grid-cols-1 gap-0 sm:grid-cols-2">
                {allFields.map(([k, v]) => (
                  <div key={k} className="border-b px-3 py-2 sm:odd:border-r">
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{k}</p>
                    <p className="mt-0.5 break-words text-[12px] text-slate-900">{fmt(v)}</p>
                  </div>
                ))}
              </div>
            </div>

            {logs.length > 0 ? (
              <div className="rounded-xl border bg-white p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Call Notes / Logs</p>
                <div className="mt-2 space-y-2">
                  {logs.slice(0, 20).map((l: any, i: number) => (
                    <div key={l.id ?? i} className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                      <p className="font-semibold">{String(l.status ?? "Log")} {l.durationSeconds ? `· ${l.durationSeconds}s` : ""}</p>
                      {l.notes ? <p className="mt-0.5 whitespace-pre-wrap">{String(l.notes)}</p> : null}
                      <p className="mt-0.5 text-slate-500">{String(l.agentName ?? "")} {l.createdAt ? `· ${new Date(l.createdAt).toLocaleString()}` : ""}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {history.length > 0 ? (
              <div className="rounded-xl border bg-white p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Assignment & Status History</p>
                <div className="mt-2 space-y-2">
                  {history.slice(0, 30).map((h: any, i: number) => (
                    <div key={h.id ?? i} className="border-l-2 border-slate-200 pl-2 text-[11px] text-slate-700">
                      <p className="font-semibold">{String(h.action ?? h.fieldName ?? h.type ?? "Update")}{(h.fromStatus || h.toStatus || h.oldValue || h.newValue) ? ` (${String(h.fromStatus ?? h.oldValue ?? "—")} → ${String(h.toStatus ?? h.newValue ?? "—")})` : ""}</p>
                      {h.note ? <p className="text-slate-600">{String(h.note)}</p> : null}
                      <p className="text-slate-500">{String(h.changedByName ?? h.actorName ?? h.userName ?? "System")} · {h.createdAt ? new Date(h.createdAt).toLocaleString() : ""}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Sheet>
  );
}
