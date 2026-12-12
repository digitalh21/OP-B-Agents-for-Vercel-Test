"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, MousePointerClick, RefreshCcw, Save, Users2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, Label, NativeSelect, SectionCard } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { useApp } from "@/components/app-shell";
import {
  ORG_LEVEL_META,
  ORG_LEVEL_ORDER,
  POSITION_LABELS,
  canReportTo,
  levelOf,
  positionOf,
  positionToFields,
  validManagersFor,
  type Person,
  type OrgTreeNode,
  type Position,
} from "@/lib/org-hierarchy";
import type { OrgVisibility } from "@/lib/nav-layout";
import { cn } from "@/lib/utils";

type Payload = { people: Person[]; tree: { roots: OrgTreeNode[]; unassigned: Person[] }; visibility: OrgVisibility; canEdit: boolean };

/** Super Admin, Admin, Manager, Team Lead, HR and Agent are all supported. */
const POSITION_OPTIONS: Array<{ value: Position; label: string }> = (
  ["SUPER_ADMIN", "ADMIN", "MANAGER", "TEAM_LEAD", "HR", "AGENT"] as Position[]
).map((value) => ({ value, label: POSITION_LABELS[value] }));

/**
 * Org Hierarchy & Tree — interactive mind-map of the reporting structure
 * (Admin → Manager → Team Lead → Agent).
 *
 * Two ways to edit, one Save:
 *   • drag a card onto a valid senior card to re-point its reporting line
 *   • click a card to open the drawer and change Position / Reporting Manager
 * The Profile Visibility Settings panel controls which levels an agent sees on
 * their own portal. Everything is persisted through /api/hr/org-hierarchy.
 */
export function OrgHierarchy() {
  const { user } = useApp();
  const canEdit = user.role === "ADMIN" || user.role === "HR";

  const [data, setData] = useState<Payload | null>(null);
  const [draft, setDraft] = useState<Record<string, { position?: Position; reportingToId?: string | null }>>({});
  const [visibility, setVisibility] = useState<OrgVisibility>({ admin: true, manager: true, teamLead: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Person | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/hr/org-hierarchy", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as Payload;
      setData(json);
      setVisibility(json.visibility);
      setDraft({});
    } else {
      toast.error("Could not load the hierarchy");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** People with the local draft applied — the tree and dropdowns stay in sync. */
  const people = useMemo<Person[]>(() => {
    const base = data?.people ?? [];
    return base.map((p) => {
      const d = draft[p.id];
      if (!d) return p;
      const position = d.position ?? positionOf(p);
      const fields = positionToFields(position);
      return {
        ...p,
        role: fields.role,
        orgLevel: fields.orgLevel,
        reportingToId: d.reportingToId !== undefined ? d.reportingToId : p.reportingToId,
      };
    });
  }, [data, draft]);

  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const dirty = Object.keys(draft).length > 0;

  /** Drop a dragged card onto a target: only upward reporting is allowed. */
  function assign(childId: string, parentId: string) {
    if (!canEdit) return;
    const child = byId.get(childId);
    const parent = byId.get(parentId);
    if (!child || !parent || child.id === parent.id) return;
    if (!canReportTo(levelOf(child), levelOf(parent))) {
      toast.error(`${ORG_LEVEL_META[levelOf(child)].label} cannot report to a ${ORG_LEVEL_META[levelOf(parent)].label}`);
      return;
    }
    setDraft((d) => ({ ...d, [childId]: { ...d[childId], reportingToId: parentId } }));
    toast.success(`${child.name} now reports to ${parent.name}`);
  }

  function patchSelected(patch: { position?: Position; reportingToId?: string | null }) {
    if (!selected) return;
    setDraft((d) => ({ ...d, [selected.id]: { ...d[selected.id], ...patch } }));
    setSelected((s) => (s ? { ...s, ...patch, reportingToId: patch.reportingToId !== undefined ? patch.reportingToId : s.reportingToId } : s));
  }

  async function save() {
    if (!canEdit) return;
    setSaving(true);
    try {
      const updates = Object.entries(draft).map(([id, d]) => ({ id, position: d.position, reportingToId: d.reportingToId }));
      const res = await fetch("/api/hr/org-hierarchy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates, visibility }),
      });
      const json = (await res.json()) as { error?: string; updated?: number; people?: Person[]; tree?: Payload["tree"]; visibility?: OrgVisibility };
      if (!res.ok) throw new Error(json.error ?? `Save failed (${res.status})`);
      if (json.people && json.tree && json.visibility) {
        setData({ people: json.people, tree: json.tree, visibility: json.visibility, canEdit });
        setVisibility(json.visibility);
      } else {
        await load();
      }
      setDraft({});
      toast.success(`Hierarchy & visibility saved${json.updated ? ` — ${json.updated} change(s)` : ""}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Card                                                                */
  /* ------------------------------------------------------------------ */

  function Card({ person, depth }: { person: Person; depth: number }) {
    const level = levelOf(person);
    const meta = ORG_LEVEL_META[level];
    const manager = person.reportingToId ? byId.get(person.reportingToId) : null;
    const changed = Boolean(draft[person.id]);
    return (
      <div className={cn("relative", depth > 0 && "ml-4 border-l-2 border-slate-200 pl-3 sm:ml-6")}>
        <div
          draggable={canEdit}
          onDragStart={(e) => {
            setDragId(person.id);
            e.dataTransfer.setData("text/plain", person.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => setDragId(null)}
          onDragOver={(e) => {
            if (dragId && dragId !== person.id) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            const id = e.dataTransfer.getData("text/plain") || dragId;
            if (id) assign(id, person.id);
            setDragId(null);
          }}
          onClick={() => setSelected(person)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSelected(person)}
          className={cn(
            "mb-2 flex cursor-pointer flex-wrap items-center gap-2 rounded-xl border px-3 py-2 shadow-sm transition hover:shadow-md",
            meta.className,
            dragId === person.id && "opacity-50",
            changed && cn(meta.ring, "border-dashed"),
          )}
        >
          <Users2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="text-sm font-bold">{person.name}</span>
          <span className="rounded-full bg-white/70 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">{meta.label}</span>
          <span className="text-[10px] text-slate-600">{manager ? `reports to ${manager.name}` : "no reporting line"}</span>
          <MousePointerClick className="ml-auto h-3.5 w-3.5 opacity-50" aria-hidden="true" />
        </div>
        {data?.tree && <Children nodes={childNodes(person.id)} depth={depth + 1} />}
      </div>
    );
  }

  /** Children of a person from the live tree payload, re-pointed by the draft. */
  function childNodes(parentId: string): Person[] {
    return people.filter((p) => p.reportingToId === parentId && p.id !== parentId);
  }

  function Children({ nodes, depth }: { nodes: Person[]; depth: number }) {
    if (nodes.length === 0) return null;
    return (
      <div>
        {nodes.map((p) => (
          <Card key={p.id} person={p} depth={depth} />
        ))}
      </div>
    );
  }

  const roots = people.filter((p) => levelOf(p) === "admin" || !p.reportingToId || !byId.has(p.reportingToId) || p.reportingToId === p.id);
  const selectedManagers = selected ? validManagersFor(selected, people) : [];

  return (
    <div className="space-y-3">
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]">
        <SectionCard
          title="Org Hierarchy & Tree"
          icon={<Users2 className="h-3.5 w-3.5" />}
          action={
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
            </Button>
          }
        >
          <p className="mb-2 text-[11px] text-muted-foreground">
            Drag an Agent onto a Team Lead or Manager, a Team Lead onto a Manager, or a Manager onto an Admin — or click any card to change its Position and Reporting Manager.
          </p>
          {loading && !data ? <p className="text-xs text-muted-foreground">Loading hierarchy…</p> : null}
          {!loading && people.length === 0 ? <EmptyState title="No people yet" hint="Agents and staff appear here once they exist." icon="👥" /> : null}
          <div className="space-y-1">
            {roots.map((p) => (
              <Card key={p.id} person={p} depth={0} />
            ))}
          </div>
          {ORG_LEVEL_ORDER.map((level) => {
            const loners = people.filter((p) => levelOf(p) === level && !roots.some((r) => r.id === p.id) && !byId.get(p.reportingToId ?? "")?.id);
            if (loners.length === 0) return null;
            return (
              <div key={level} className="mt-3">
                <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">Unassigned · {ORG_LEVEL_META[level].label}</p>
                <div className="flex flex-wrap gap-2">
                  {loners.map((p) => (
                    <Card key={p.id} person={p} depth={0} />
                  ))}
                </div>
              </div>
            );
          })}
        </SectionCard>

        {/* ---- Profile Visibility Settings ---- */}
        <SectionCard title="Profile Visibility Settings" icon={<Users2 className="h-3.5 w-3.5" />}>
          <p className="mb-2 text-[11px] text-muted-foreground">
            Only the ticked levels appear on an Agent&apos;s profile card and portal. Unticked levels stay hidden from the agent.
          </p>
          <div className="space-y-2">
            {(
              [
                { key: "admin", label: "Show Super Admin / Admin name" },
                { key: "manager", label: "Show Manager name" },
                { key: "teamLead", label: "Show Team Lead name" },
              ] as const
            ).map((row) => (
              <label key={row.key} className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={visibility[row.key]}
                  disabled={!canEdit}
                  onChange={(e) => setVisibility((v) => ({ ...v, [row.key]: e.target.checked }))}
                  className="h-4 w-4 accent-blue-700"
                />
                {row.label}
              </label>
            ))}
          </div>
          <Button className="mt-3 w-full gap-1.5 bg-blue-700 text-white hover:bg-blue-800" disabled={!canEdit || saving || (!dirty && JSON.stringify(visibility) === JSON.stringify(data?.visibility ?? visibility))} onClick={() => void save()}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Hierarchy &amp; Visibility
          </Button>
          {!canEdit ? <p className="mt-2 text-[10px] text-muted-foreground">Read-only — only Admin or HR can change the hierarchy.</p> : null}
        </SectionCard>
      </div>

      {/* ---- click-to-change drawer ---- */}
      <Sheet open={Boolean(selected)} onOpenChange={(v) => !v && setSelected(null)} title={selected ? `Edit · ${selected.name}` : "Edit"} description="Change this person's position or reporting manager.">
        {selected ? (
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Position</Label>
              <NativeSelect
                value={positionOf(selected)}
                disabled={!canEdit}
                onChange={(e) => patchSelected({ position: e.target.value as Position })}
              >
                {POSITION_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>Reporting Manager</Label>
              <NativeSelect
                value={selected.reportingToId ?? ""}
                disabled={!canEdit}
                onChange={(e) => patchSelected({ reportingToId: e.target.value || null })}
              >
                <option value="">No reporting line</option>
                {selectedManagers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {ORG_LEVEL_META[levelOf(m)].label}
                  </option>
                ))}
              </NativeSelect>
              {selectedManagers.length === 0 ? <p className="text-[10px] text-muted-foreground">No valid senior reporting line exists yet.</p> : null}
            </div>
            <p className="rounded-lg bg-slate-50 p-2 text-[11px] text-slate-600">
              Changes stay in draft until you press <strong>Save Hierarchy &amp; Visibility</strong> on the panel.
            </p>
            <Button className="w-full" variant="outline" onClick={() => setSelected(null)}>
              Done
            </Button>
          </div>
        ) : null}
      </Sheet>
    </div>
  );
}
