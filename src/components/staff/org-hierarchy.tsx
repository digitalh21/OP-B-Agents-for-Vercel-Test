"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Briefcase,
  ChevronDown,
  ChevronUp,
  Crown,
  Eye,
  GripVertical,
  Headset,
  Loader2,
  Maximize,
  Minus,
  Network,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Unlink,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, Label, NativeSelect } from "@/components/ui/field";
import { Sheet } from "@/components/ui/dialog";
import { useApp } from "@/components/app-shell";
import {
  ORG_LEVEL_META,
  POSITION_LABELS,
  canReportTo,
  levelOf,
  positionOf,
  positionToFields,
  validManagersFor,
  visibleReportingChain,
  type OrgLevel,
  type Person,
  type Position,
} from "@/lib/org-hierarchy";
import type { OrgVisibility } from "@/lib/nav-layout";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

type Payload = { people: Person[]; tree: { roots: OrgTreeNodeLite[]; unassigned: Person[] }; visibility: OrgVisibility; canEdit: boolean };
type OrgTreeNodeLite = Person & { children?: OrgTreeNodeLite[] };

/** Exact hierarchy roles (top to bottom). */
const POSITION_OPTIONS: Array<{ value: Position; label: string }> = (
  ["SUPER_ADMIN", "MANAGER", "HR", "TEAM_LEAD", "AGENT"] as Position[]
).map((value) => ({ value, label: POSITION_LABELS[value] }));

const LEVEL_AVATAR: Record<OrgLevel, string> = {
  admin: "bg-violet-100 text-violet-700",
  manager: "bg-blue-100 text-blue-700",
  teamLead: "bg-emerald-100 text-emerald-700",
  hr: "bg-sky-100 text-sky-700",
  agent: "bg-amber-100 text-amber-800",
};

const LEVEL_ROLE_TEXT: Record<OrgLevel, string> = {
  admin: "text-violet-700",
  manager: "text-blue-700",
  teamLead: "text-emerald-700",
  hr: "text-sky-700",
  agent: "text-amber-700",
};

const LEVEL_ICON: Record<OrgLevel, LucideIcon> = {
  admin: Crown,
  manager: Briefcase,
  teamLead: Network,
  hr: Briefcase,
  agent: Headset,
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return `${parts[0]!.slice(0, 1)}${parts[parts.length - 1]!.slice(0, 1)}`.toUpperCase();
}

/**
 * Org Hierarchy & Tree — visual mind-map of the reporting structure
 * (Admin → Manager → Team Lead → Agent), matching the reference design:
 * dotted canvas, centred cards with connector lines and collapse pills,
 * zoom/fullscreen controls, and the Profile Visibility Settings sidebar
 * with a live AGENT PREVIEW. Drag a card onto a valid senior card to
 * re-point its reporting line, or click a card to edit it. One Save
 * persists everything through /api/hr/org-hierarchy.
 */
export function OrgHierarchy() {
  const { user } = useApp();
  const canEdit = user.role === "ADMIN" || user.role === "HR";
  const canvasRef = useRef<HTMLDivElement | null>(null);

  const [data, setData] = useState<Payload | null>(null);
  const [draft, setDraft] = useState<Record<string, { position?: Position; reportingToId?: string | null }>>({});
  const [visibility, setVisibility] = useState<OrgVisibility>({ admin: true, manager: true, teamLead: true });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Person | null>(null);
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [zoom, setZoom] = useState(100);
  const [previewAgentId, setPreviewAgentId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/hr/org-hierarchy", { cache: "no-store" });
    if (res.ok) {
      const json = (await safeJson(res)) as Payload;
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
  const visibilityDirty = JSON.stringify(visibility) !== JSON.stringify(data?.visibility ?? visibility);
  const canSave = canEdit && !saving && (dirty || visibilityDirty);

  /** Search filter: matching people plus all of their ancestors (so paths stay visible). */
  const visiblePeople = useMemo<Person[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return people;
    const keep = new Set<string>();
    for (const p of people) {
      if (!p.name.toLowerCase().includes(q)) continue;
      let cur: Person | undefined = p;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        keep.add(cur.id);
        cur = cur.reportingToId ? byId.get(cur.reportingToId) : undefined;
      }
    }
    return people.filter((p) => keep.has(p.id));
  }, [people, query, byId]);

  const visibleById = useMemo(() => new Map(visiblePeople.map((p) => [p.id, p])), [visiblePeople]);
  const childrenOf = useCallback(
    (parentId: string) => visiblePeople.filter((p) => p.reportingToId === parentId && p.id !== parentId),
    [visiblePeople],
  );
  const roots = useMemo(
    () =>
      visiblePeople.filter(
        (p) => !p.reportingToId || !visibleById.has(p.reportingToId) || p.reportingToId === p.id,
      ),
    [visiblePeople, visibleById],
  );

  const activeCount = useMemo(
    () => people.filter((p) => p.reportingToId && byId.has(p.reportingToId)).length,
    [people, byId],
  );
  const unassignedPeople = useMemo(
    () => people.filter((p) => !p.reportingToId && levelOf(p) !== "admin"),
    [people],
  );

  const previewAgents = useMemo(
    () => people.filter((p) => levelOf(p) === "agent").sort((a, b) => a.name.localeCompare(b.name)),
    [people],
  );
  const previewAgent = previewAgents.find((p) => p.id === previewAgentId) ?? previewAgents[0] ?? null;
  const previewChain = useMemo(
    () =>
      previewAgent
        ? visibleReportingChain(people, previewAgent.id, visibility)
        : { admin: null, manager: null, teamLead: null },
    [people, previewAgent, visibility],
  );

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

  function toggleCollapsed(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void canvasRef.current?.requestFullscreen().catch(() => undefined);
    }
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
      const json = (await safeJson(res)) as { error?: string; updated?: number; people?: Person[]; tree?: Payload["tree"]; visibility?: OrgVisibility };
      if (!res.ok) throw new Error(json?.error ?? `Save failed (${res.status})`);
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
  /* Mind-map node                                                       */
  /* ------------------------------------------------------------------ */

  function NodeCard({ person }: { person: Person }) {
    const level = levelOf(person);
    const RoleIcon = LEVEL_ICON[level];
    const changed = Boolean(draft[person.id]);
    return (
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
        title={`${person.name} — click to edit, drag onto a senior card to re-point reporting`}
        className={cn(
          "flex w-[200px] cursor-grab items-center gap-3 rounded-xl border border-slate-200 bg-white px-3.5 py-3 shadow-sm transition hover:shadow-md active:cursor-grabbing",
          dragId === person.id && "opacity-50",
          changed && "border-dashed ring-2 ring-blue-400",
        )}
      >
        <span
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-extrabold",
            LEVEL_AVATAR[level],
          )}
        >
          {initials(person.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-slate-900">{person.name}</span>
          <span className={cn("mt-0.5 flex items-center gap-1 text-[11px] font-semibold", LEVEL_ROLE_TEXT[level])}>
            <RoleIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {POSITION_LABELS[positionOf(person)]}
          </span>
        </span>
        <GripVertical className="h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
      </div>
    );
  }

  function Node({ person }: { person: Person }) {
    const kids = childrenOf(person.id);
    const isCollapsed = collapsed.has(person.id);
    return (
      <div className="flex flex-col items-center">
        <NodeCard person={person} />
        {kids.length > 0 ? (
          <>
            <button
              type="button"
              onClick={() => toggleCollapsed(person.id)}
              aria-expanded={!isCollapsed}
              title={isCollapsed ? "Expand reports" : "Collapse reports"}
              className="z-10 -mt-px flex items-center gap-0.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 shadow-sm transition hover:border-blue-300 hover:text-blue-700"
            >
              {kids.length}
              {isCollapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
            </button>
            {!isCollapsed ? (
              <>
                <div className="h-5 w-px bg-blue-400" aria-hidden="true" />
                <div className="relative flex justify-center gap-5">
                  {kids.map((kid, idx) => (
                    <div key={kid.id} className="relative flex flex-col items-center pt-5">
                      <span className="absolute left-1/2 top-0 h-5 w-px -translate-x-1/2 bg-blue-400" aria-hidden="true" />
                      {kids.length > 1 ? (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute top-0 h-px bg-blue-400",
                            idx === 0 ? "left-1/2 right-0" : idx === kids.length - 1 ? "left-0 right-1/2" : "left-0 right-0",
                          )}
                        />
                      ) : null}
                      <Node person={kid} />
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </>
        ) : null}
      </div>
    );
  }

  const selectedManagers = selected ? validManagersFor(selected, people) : [];

  const visibilityRows: Array<{
    key: keyof OrgVisibility;
    label: string;
    hint?: string;
    icon: LucideIcon;
    iconClass: string;
  }> = [
    { key: "admin", label: "Show Admin name", hint: "Includes Super Admin", icon: Crown, iconClass: "bg-violet-100 text-violet-600" },
    { key: "manager", label: "Show Manager name", icon: Briefcase, iconClass: "bg-blue-100 text-blue-700" },
    { key: "teamLead", label: "Show Team Lead name", icon: Network, iconClass: "bg-emerald-100 text-emerald-700" },
  ];

  const previewEntries: Array<{ level: OrgLevel; person: Person }> = previewAgent
    ? ([
        { level: "admin" as OrgLevel, person: previewChain.admin },
        { level: "manager" as OrgLevel, person: previewChain.manager },
        { level: "teamLead" as OrgLevel, person: previewChain.teamLead },
      ].filter((e): e is { level: OrgLevel; person: Person } => Boolean(e.person)))
    : [];

  return (
    <div className="space-y-4">
      {/* ---- header ---- */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Org Hierarchy &amp; Tree</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Drag a person onto their manager, or select their card to edit.
          </p>
        </div>
        <Button
          onClick={() => void save()}
          disabled={!canSave}
          className="gap-1.5 rounded-lg bg-blue-500 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-blue-600 disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Hierarchy &amp; Visibility
        </Button>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* ---- mind-map canvas ---- */}
        <div ref={canvasRef} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
            <p className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Network className="h-4 w-4 text-blue-600" aria-hidden="true" />
              Reporting lines
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">
                {activeCount} active
              </span>
            </p>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Find a person..."
                aria-label="Find a person"
                className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-700 outline-none transition placeholder:text-slate-400 focus:border-blue-300 focus:bg-white focus:ring-2 focus:ring-blue-100"
              />
            </div>
          </div>

          <div
            className="max-h-[680px] overflow-auto [touch-action:pan-x_pan-y]"
            style={{
              backgroundImage: "radial-gradient(circle, #dbe4f0 1px, transparent 1px)",
              backgroundSize: "22px 22px",
            }}
          >
            {loading && !data ? (
              <p className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading hierarchy…
              </p>
            ) : people.length === 0 ? (
              <div className="p-6">
                <EmptyState title="No people yet" hint="Agents and staff appear here once they exist." icon="👥" />
              </div>
            ) : (
              <div className="min-w-max px-8 py-8">
                <div
                  className="flex flex-col items-center transition-transform"
                  style={{ transform: `scale(${zoom / 100})`, transformOrigin: "top center" }}
                >
                  <div className="flex flex-wrap justify-center gap-10">
                    {roots.map((p) => (
                      <Node key={p.id} person={p} />
                    ))}
                  </div>
                  {query.trim() && roots.length === 0 ? (
                    <p className="py-8 text-sm text-muted-foreground">No people match “{query}”.</p>
                  ) : null}
                </div>

                {unassignedPeople.length > 0 && !query.trim() ? (
                  <div className="mt-10 border-t border-dashed border-slate-200 pt-4">
                    <p className="mb-3 text-center text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Unassigned
                    </p>
                    <div className="flex flex-wrap justify-center gap-4">
                      {unassignedPeople.map((p) => (
                        <Node key={p.id} person={p} />
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5">
            <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
              <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
              {unassignedPeople.length} unassigned
            </p>
            <div className="flex items-center gap-2 text-slate-600">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(50, z - 10))}
                className="flex h-7 w-7 items-center justify-center rounded-md transition hover:bg-slate-100"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="min-w-10 text-center text-xs font-semibold tabular-nums">{zoom}%</span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(150, z + 10))}
                className="flex h-7 w-7 items-center justify-center rounded-md transition hover:bg-slate-100"
              >
                <Plus className="h-4 w-4" />
              </button>
              <span className="h-5 w-px bg-slate-200" aria-hidden="true" />
              <button
                type="button"
                aria-label="Toggle fullscreen"
                onClick={toggleFullscreen}
                className="flex h-7 w-7 items-center justify-center rounded-md transition hover:bg-slate-100"
              >
                <Maximize className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* ---- Profile Visibility Settings ---- */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <ShieldCheck className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Profile Visibility Settings
          </p>
          <p className="mb-3 mt-1 text-[11px] leading-snug text-muted-foreground">
            Choose which names appear on an agent&apos;s profile card and in their portal.
          </p>

          <div className="space-y-2">
            {visibilityRows.map((row) => {
              const RowIcon = row.icon;
              const checked = Boolean(visibility[row.key]);
              return (
                <label
                  key={row.key}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition",
                    checked ? "border-blue-300 bg-blue-50/50" : "border-slate-200 bg-white hover:border-slate-300",
                  )}
                >
                  <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", row.iconClass)}>
                    <RowIcon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-800">{row.label}</span>
                    {row.hint ? <span className="block text-[11px] text-muted-foreground">{row.hint}</span> : null}
                  </span>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!canEdit}
                    onChange={(e) => setVisibility((v) => ({ ...v, [row.key]: e.target.checked }))}
                    aria-label={row.label}
                    className="h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-blue-600"
                  />
                </label>
              );
            })}
          </div>

          <div className="mt-4 border-t border-slate-100 pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              Agent Preview
            </p>
            {previewAgents.length > 0 ? (
              <>
                <NativeSelect
                  aria-label="Preview as agent"
                  value={previewAgent?.id ?? ""}
                  onChange={(e) => setPreviewAgentId(e.target.value || null)}
                  className="w-full rounded-lg border-slate-200 bg-white text-sm"
                >
                  {previewAgents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>

                <div className="mt-2 space-y-2">
                  {previewEntries.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <p className="text-[11px] text-muted-foreground">
                        No reporting names are visible to this agent with the current settings.
                      </p>
                    </div>
                  ) : (
                    previewEntries.map((entry) => {
                      const EntryIcon = LEVEL_ICON[entry.level];
                      return (
                        <div key={entry.level} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <p className={cn("flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider", LEVEL_ROLE_TEXT[entry.level])}>
                            <EntryIcon className="h-3.5 w-3.5" aria-hidden="true" />
                            {ORG_LEVEL_META[entry.level].label}
                          </p>
                          <p className="mt-1 truncate text-sm font-semibold text-slate-800">{entry.person.name}</p>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">No agents available for preview yet.</p>
            )}
          </div>

          {!canEdit ? (
            <p className="mt-3 text-[10px] text-muted-foreground">Read-only — only Admin or HR can change the hierarchy.</p>
          ) : null}
        </div>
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
              Changes stay in draft until you press <strong>Save Hierarchy &amp; Visibility</strong> above.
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
