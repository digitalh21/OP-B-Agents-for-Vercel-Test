"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, CheckCircle2, ChevronDown, FileText, Loader2, Plus, RefreshCw, ShieldCheck, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Input, Label, NativeSelect, Stat, Textarea } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { cn, dateTime, timeAgo } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

type Policy = {
  id: number; title: string; category: string; content: string; contentBody?: string; sections?: Array<{ heading: string; body: string }>; documentUrl?: string | null; roleScope: string; isMandatory: boolean; isPublished: boolean; status?: string; sortOrder: number; createdByName: string | null; createdAt: string; updatedAt: string; ackCount: number; acknowledgedByMe: boolean;
};
type Ack = { id: number; policyId: number; userId: string; userName: string | null; userRole: string | null; acknowledgedAt: string };

const TABS = [
  { key: "overview", label: "Overview" },
  { key: "roles", label: "Role-Based SAP" },
  { key: "rules", label: "Rules & Regulations" },
  { key: "acks", label: "Acknowledgements" },
  { key: "audit", label: "Audit History" },
] as const;
type Tab = (typeof TABS)[number]["key"];

const ROLES = ["ALL", "ADMIN", "MANAGER", "HR", "AGENT"] as const;
const ROLE_LABELS: Record<string, string> = { ALL: "All Roles", ADMIN: "Super Admin", MANAGER: "Sales Manager / Team Lead", HR: "HR Manager", AGENT: "Agent" };

export function SapPage() {
  const [tab, setTab] = useState<Tab>("overview");
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [acks, setAcks] = useState<Ack[]>([]);
  const [stats, setStats] = useState({ totalPolicies: 0, mandatory: 0, acknowledgedMandatory: 0, compliancePct: 100 });
  const [viewer, setViewer] = useState<{ isStaff: boolean; role: string; id: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [openNew, setOpenNew] = useState(false);
  const [editing, setEditing] = useState<Policy | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [form, setForm] = useState({ title: "", category: "General", content: "", roleScope: "ALL", isMandatory: false, isPublished: true, status: "published" as "draft" | "published", documentUrl: "", sections: [] as Array<{ heading: string; body: string }> });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/sap", { cache: "no-store" });
      const json = await safeJson(res);
      if (res.ok) {
        setPolicies(json.policies ?? []);
        setAcks(json.acknowledgements ?? []);
        setStats(json.stats ?? { totalPolicies: 0, mandatory: 0, acknowledgedMandatory: 0, compliancePct: 100 });
        setViewer(json.viewer ?? null);
      }
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const byRole = useMemo(() => {
    const map: Record<string, Policy[]> = { ALL: [], ADMIN: [], MANAGER: [], HR: [], AGENT: [] };
    for (const p of policies) (map[p.roleScope] ?? map.ALL).push(p);
    return map;
  }, [policies]);

  function openCreate() {
    setEditing(null);
    setForm({ title: "", category: "General", content: "", roleScope: "ALL", isMandatory: false, isPublished: true, status: "published", documentUrl: "", sections: [] });
    setOpenNew(true);
  }

  function openEdit(p: Policy) {
    setEditing(p);
    setForm({ title: p.title, category: p.category, content: p.content || p.contentBody || "", roleScope: p.roleScope, isMandatory: p.isMandatory, isPublished: p.isPublished, status: ((p.status ?? (p.isPublished ? "published" : "draft")) as "draft" | "published"), documentUrl: p.documentUrl ?? "", sections: Array.isArray(p.sections) ? p.sections : [] });
    setOpenNew(true);
  }

  async function savePolicy() {
    if (form.title.trim().length < 3) return toast.error("Title must be at least 3 characters");
    setBusy(true);
    try {
      const res = await fetch("/api/sap", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editing ? { id: editing.id, ...form, contentBody: form.content } : { action: "create_policy", ...form, contentBody: form.content }),
      });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success(editing ? "Policy updated" : "Policy created");
      setOpenNew(false);
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function removePolicy(id: number) {
    if (!window.confirm("Delete this SAP document? This cannot be undone.")) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/sap?id=${id}`, { method: "DELETE" });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success("Policy deleted");
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  async function acknowledge(policyId: number) {
    setBusy(true);
    try {
      const res = await fetch("/api/sap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "acknowledge", policyId }) });
      const json = await safeJson(res);
      if (!res.ok) throw new Error(json?.error ?? "Failed");
      toast.success(json.alreadyAcknowledged ? "Already acknowledged" : "Acknowledged");
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); } finally { setBusy(false); }
  }

  function renderPolicyDoc(p: Policy) {
    const sections = Array.isArray(p.sections) ? p.sections : [];
    return (
      <div className="space-y-3">
        {p.content ? <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-slate-700">{p.content}</div> : null}
        {sections.map((s, i) => (
          <div key={i} className="rounded-xl border bg-slate-50 p-3">
            {s.heading ? <p className="text-sm font-bold text-slate-900">{s.heading}</p> : null}
            {s.body ? <div className="mt-1 whitespace-pre-wrap text-[12px] leading-relaxed text-slate-700">{s.body}</div> : null}
          </div>
        ))}
        {p.documentUrl ? (
          <a href={p.documentUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100">
            Open attachment / document
          </a>
        ) : null}
        <div className="pt-1">
          {!p.acknowledgedByMe ? (
            <Button size="sm" variant="outline" className="gap-1.5" disabled={busy} onClick={() => void acknowledge(p.id)}><ShieldCheck className="h-3.5 w-3.5" /> Acknowledge</Button>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Acknowledged</span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-3 sm:p-4 lg:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl"><BookOpen className="h-6 w-6 text-blue-600" /> SAP</h1>
          <p className="mt-1 text-sm text-slate-500">Standard operating procedures, role-based rules, and compliance acknowledgements.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="gap-2 rounded-xl" onClick={() => void load()} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Refresh</Button>
          {viewer?.isStaff ? <Button className="gap-2 rounded-xl bg-blue-600 text-white hover:bg-blue-700" onClick={openCreate}><Plus className="h-4 w-4" /> New Policy</Button> : null}
        </div>
      </div>

      <div className="flex overflow-x-auto no-scrollbar">
        <div className="inline-flex min-w-max items-center gap-1 rounded-xl bg-slate-100 p-1">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)} className={cn("min-h-[40px] whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition", tab === t.key ? "bg-blue-600 text-white shadow-sm" : "text-slate-600 hover:bg-white/70 hover:text-slate-900")}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "overview" ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Total Policies" value={stats.totalPolicies} />
            <Stat label="Mandatory" value={stats.mandatory} tone="warn" />
            <Stat label="Acknowledged (me)" value={stats.acknowledgedMandatory} tone="success" />
            <Stat label="Compliance" value={`${stats.compliancePct}%`} tone={stats.compliancePct === 100 ? "success" : "warn"} />
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-100 px-4 py-3"><p className="text-sm font-bold text-slate-900">Active Policies</p></div>
            <div className="space-y-2 p-3 sm:p-4">
              {policies.filter((p) => p.isPublished).slice(0, 10).map((p) => (
                <div key={p.id} className="rounded-xl border">
                  <button type="button" onClick={() => setExpanded(expanded === p.id ? null : p.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{p.title}</p>
                      <p className="text-[11px] text-slate-500">{p.category} · {ROLE_LABELS[p.roleScope] ?? p.roleScope}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {((p.status ?? (p.isPublished ? "published" : "draft")) === "draft") ? <Badge variant="muted">Draft</Badge> : <Badge variant="success">Published</Badge>}
                      {p.isMandatory ? <Badge variant="warn">Mandatory</Badge> : <Badge variant="muted">Optional</Badge>}
                      {p.acknowledgedByMe ? <Badge variant="success">Acknowledged</Badge> : <Badge variant="default">Pending</Badge>}
                      <ChevronDown className={cn("h-4 w-4 text-slate-400 transition", expanded === p.id && "rotate-180")} />
                    </div>
                  </button>
                  {expanded === p.id ? <div className="border-t px-4 py-3">{renderPolicyDoc(p)}</div> : null}
                </div>
              ))}
              {policies.length === 0 ? <EmptyState title="No policies yet" hint="Create your first SAP policy to get started." icon="📘" /> : null}
            </div>
          </div>
        </div>
      ) : null}

      {tab === "roles" ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {ROLES.map((role) => (
            <div key={role} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
                <div className="flex items-center gap-2"><Users className="h-4 w-4 text-blue-600" /><p className="text-sm font-bold text-slate-900">{ROLE_LABELS[role]}</p></div>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{(byRole[role] ?? []).length}</span>
              </div>
              <div className="space-y-2 p-3">
                {(byRole[role] ?? []).length === 0 ? <p className="rounded-xl border border-dashed p-4 text-center text-xs text-slate-500">No policies assigned.</p> : null}
                {(byRole[role] ?? []).map((p) => (
                  <div key={p.id} className="rounded-xl border">
                    <button type="button" onClick={() => setExpanded(expanded === p.id ? null : p.id)} className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left">
                      <p className="text-sm font-semibold text-slate-900">{p.title}</p>
                      <ChevronDown className={cn("h-4 w-4 text-slate-400 transition", expanded === p.id && "rotate-180")} />
                    </button>
                    {expanded === p.id ? <div className="border-t px-3 py-3">{renderPolicyDoc(p)}</div> : null}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "rules" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3"><p className="text-sm font-bold text-slate-900">Rules &amp; Regulations</p><p className="text-xs text-slate-500">Click a title to expand the full SOP document. Management can create, edit, and publish.</p></div>
          <div className="space-y-2 p-3 sm:p-4">
            {policies.length === 0 ? <EmptyState title="No rules yet" hint="Create a policy to define rules and regulations." icon="📜" /> : null}
            {policies.map((p) => (
              <div key={p.id} className="rounded-xl border border-slate-200">
                <button type="button" onClick={() => setExpanded(expanded === p.id ? null : p.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50/60">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">{p.title}</p>
                    <p className="text-[11px] text-slate-500">{p.category} · {ROLE_LABELS[p.roleScope] ?? p.roleScope} · {timeAgo(p.updatedAt)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {((p.status ?? (p.isPublished ? "published" : "draft")) === "draft") ? <Badge variant="muted">Draft</Badge> : <Badge variant="success">Published</Badge>}
                    {p.isMandatory ? <Badge variant="warn">Mandatory</Badge> : <Badge variant="muted">Optional</Badge>}
                    {p.acknowledgedByMe ? <Badge variant="success">Acknowledged</Badge> : null}
                    <ChevronDown className={cn("h-4 w-4 text-slate-400 transition", expanded === p.id && "rotate-180")} />
                  </div>
                </button>
                {expanded === p.id ? (
                  <div className="border-t px-4 py-4">
                    {renderPolicyDoc(p)}
                    {viewer?.isStaff ? (
                      <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
                        <Button size="sm" variant="outline" onClick={() => openEdit(p)}>Edit</Button>
                        <Button size="sm" variant="ghost" className="text-rose-600" disabled={busy} onClick={() => void removePolicy(p.id)}><Trash2 className="h-3.5 w-3.5" /> Delete</Button>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "acks" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3"><p className="text-sm font-bold text-slate-900">Acknowledgements</p><p className="text-xs text-slate-500">Track who has read and acknowledged mandatory SAP rules.</p></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground"><tr><th className="p-3">User</th><th className="p-3">Role</th><th className="p-3">Policy</th><th className="p-3">Acknowledged At</th></tr></thead>
              <tbody>
                {acks.length === 0 ? <tr><td colSpan={4} className="p-6 text-center text-muted-foreground">No acknowledgements yet.</td></tr> : null}
                {acks.map((a) => {
                  const policy = policies.find((p) => p.id === a.policyId);
                  return (
                    <tr key={a.id} className="border-t">
                      <td className="p-3 font-medium text-slate-900">{a.userName ?? a.userId}</td>
                      <td className="p-3">{a.userRole ?? "—"}</td>
                      <td className="p-3">{policy?.title ?? `Policy #${a.policyId}`}</td>
                      <td className="p-3 whitespace-nowrap">{dateTime(a.acknowledgedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "audit" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-4 py-3"><p className="text-sm font-bold text-slate-900">Audit History</p><p className="text-xs text-slate-500">Policy changes are logged directly to Turso (turso_audit_logs).</p></div>
          <div className="p-4">
            <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
              <p className="font-semibold">Turso-backed audit trail</p>
              <p className="mt-1 text-[12px] leading-relaxed">SAP create/update/delete/acknowledge actions are written directly to <code className="font-mono">turso_audit_logs</code> via <code className="font-mono">@libsql/client/web</code>. View the full stream in <strong>Admin → Audit Trail</strong> or the Audit Trail tab in Agents &amp; HR.</p>
            </div>
          </div>
        </div>
      ) : null}

      <Sheet open={openNew} onOpenChange={setOpenNew} title={editing ? "Edit SAP Document" : "New SAP Document"} description="Compose a structured SOP/rule document, assign it to a role, and publish it.">
        <div className="space-y-3 p-4">
          <div className="space-y-1"><Label>Title *</Label><Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="Policy title" /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Category</Label><Input value={form.category} onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))} placeholder="General" /></div>
            <div className="space-y-1"><Label>Role Scope</Label>
              <NativeSelect value={form.roleScope} onChange={(e) => setForm((p) => ({ ...p, roleScope: e.target.value }))}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
              </NativeSelect>
            </div>
          </div>
          <div className="space-y-1"><Label>Document Body (rich text / formatted bullets)</Label><Textarea rows={8} value={form.content} onChange={(e) => setForm((p) => ({ ...p, content: e.target.value }))} placeholder={"Write the SOP here...\n\n• Step 1\n• Step 2\n• Step 3"} /></div>

          <div className="space-y-2 rounded-xl border bg-slate-50 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-700">Sections (optional)</p>
              <Button size="xs" variant="outline" onClick={() => setForm((p) => ({ ...p, sections: [...p.sections, { heading: "", body: "" }] }))}><Plus className="h-3 w-3" /> Add section</Button>
            </div>
            {form.sections.map((sec, i) => (
              <div key={i} className="space-y-2 rounded-lg border bg-white p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-slate-600">Section {i + 1}</p>
                  <button type="button" className="text-[11px] text-rose-600" onClick={() => setForm((p) => ({ ...p, sections: p.sections.filter((_, idx) => idx !== i) }))}>Remove</button>
                </div>
                <Input value={sec.heading} onChange={(e) => setForm((p) => ({ ...p, sections: p.sections.map((x, idx) => idx === i ? { ...x, heading: e.target.value } : x) }))} placeholder="Section heading" />
                <Textarea rows={3} value={sec.body} onChange={(e) => setForm((p) => ({ ...p, sections: p.sections.map((x, idx) => idx === i ? { ...x, body: e.target.value } : x) }))} placeholder="Section content..." />
              </div>
            ))}
          </div>

          <div className="space-y-1"><Label>Attachment / Link (optional)</Label><Input value={form.documentUrl} onChange={(e) => setForm((p) => ({ ...p, documentUrl: e.target.value }))} placeholder="https://..." /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label>Status</Label>
              <NativeSelect value={form.status} onChange={(e) => { const v = e.target.value as "draft" | "published"; setForm((p) => ({ ...p, status: v, isPublished: v === "published" })); }}>
                <option value="draft">Draft</option>
                <option value="published">Published</option>
              </NativeSelect>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isMandatory} onChange={(e) => setForm((p) => ({ ...p, isMandatory: e.target.checked }))} /> Mandatory acknowledgement</label>
            </div>
          </div>
          <Button className="w-full gap-2 bg-blue-600 text-white hover:bg-blue-700" disabled={busy} onClick={() => void savePolicy()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} {editing ? "Save Changes" : "Create Policy"}</Button>
        </div>
      </Sheet>
    </div>
  );
}
