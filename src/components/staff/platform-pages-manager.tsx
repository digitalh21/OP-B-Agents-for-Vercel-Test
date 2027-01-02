"use client";

import { useMemo, useState } from "react";
import { GripVertical, Loader2, RotateCcw, Save, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, SectionCard } from "@/components/ui/field";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { useApp } from "@/components/app-shell";
import { NAV_ITEMS } from "@/lib/rbac";
import { MENU_KEY_CANONICAL, MENU_MATRIX, serializeMenuVisibility, type MenuVisibility } from "@/lib/menu-visibility";
import { NAV_ICON_KEYS, serializeNavLayout, type NavLayout } from "@/lib/nav-layout";
import { cn } from "@/lib/utils";
import { safeJson } from "@/lib/safe-json";

/**
 * The six org positions an Admin can target. Super Admin shares the ADMIN
 * permission role and Team Lead shares MANAGER, so those pairs always toggle
 * together — the label tells the Admin which real role the toggle writes to.
 */
const ROLES = [
  { role: "ADMIN", label: "Super Admin" },
  { role: "ADMIN", label: "Admin" },
  { role: "MANAGER", label: "Manager" },
  { role: "MANAGER", label: "Team Lead" },
  { role: "HR", label: "HR" },
  { role: "AGENT", label: "Agent" },
] as const;

type Row = { href: string; label: string; icon: string; roles: string[] };

/**
 * Platform Pages & Menu Manager — the Admin's control room for the sidebar.
 *
 *   • drag rows to reorder the navigation
 *   • rename a label or pick a different icon
 *   • Show/Hide globally, or tick the roles that may see it
 *
 * Saved as two existing settings (`nav_layout` + `role_menu_visibility`), so the
 * sidebar re-renders from `getPublicFlags()` with no deploy and no schema change.
 */
export function PlatformPagesManager() {
  const { user } = useApp();
  const canEdit = user.role === "ADMIN" || user.role === "HR";
  const { flags, refresh } = useFeatureFlags();

  const saved: NavLayout = flags.navLayout;
  const savedVisibility: MenuVisibility = flags.menuVisibility;

  const baseRows = useMemo<Row[]>(() => NAV_ITEMS.map((i) => ({ href: i.href, label: i.label, icon: i.icon, roles: [...i.roles] })), []);

  const initialOrder = useMemo(() => {
    const rank = new Map(saved.order.map((href, i) => [href, i]));
    return [...baseRows]
      .map((r, i) => ({ r, i, rank: rank.get(r.href) ?? Number.MAX_SAFE_INTEGER }))
      .sort((a, b) => (a.rank === b.rank ? a.i - b.i : a.rank - b.rank))
      .map(({ r }) => r.href);
  }, [baseRows, saved.order]);

  const [order, setOrder] = useState<string[]>(initialOrder);
  const [labels, setLabels] = useState<Record<string, string>>({ ...saved.labels });
  const [icons, setIcons] = useState<Record<string, string>>({ ...saved.icons });
  const [hidden, setHidden] = useState<string[]>([...saved.hidden]);
  const [roleVis, setRoleVis] = useState<MenuVisibility>({ ...savedVisibility });
  const [dragHref, setDragHref] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const byHref = useMemo(() => new Map(baseRows.map((r) => [r.href, r])), [baseRows]);
  const ordered = order.map((h) => byHref.get(h)).filter((r): r is Row => Boolean(r));
  const rows = [...ordered, ...baseRows.filter((r) => !order.includes(r.href))];

  const menuIdFor = (href: string) => MENU_MATRIX.find((m) => m.href === href)?.id ?? MENU_KEY_CANONICAL(href.replace(/^\//, "").replace(/\//g, "-"));
  const rolesFor = (href: string): string[] => roleVis[menuIdFor(href)] ?? byHref.get(href)?.roles ?? [];

  function move(from: string, to: string) {
    if (from === to) return;
    setOrder((current) => {
      const list = rows.map((r) => r.href).filter((h) => h !== from);
      const at = list.indexOf(to);
      list.splice(at < 0 ? list.length : at, 0, from);
      return list;
    });
  }

  function toggleHidden(href: string) {
    setHidden((h) => (h.includes(href) ? h.filter((x) => x !== href) : [...h, href]));
  }

  function toggleRole(href: string, role: string) {
    const id = menuIdFor(href);
    const current = rolesFor(href);
    const next = current.includes(role) ? current.filter((r) => r !== role) : [...current, role];
    setRoleVis((v) => ({ ...v, [id]: next }));
  }

  async function save() {
    if (!canEdit) return;
    setSaving(true);
    try {
      const layout: NavLayout = { order: rows.map((r) => r.href), labels, icons, hidden };
      const serialized = serializeNavLayout(layout);
      const res = await fetch("/api/settings/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updates: {
            // canonical + legacy alias stay in step
            platform_pages_layout: serialized,
            nav_layout: serialized,
            role_menu_visibility: serializeMenuVisibility(roleVis),
          },
        }),
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Save failed (${res.status})`);
      await refresh();
      toast.success("Sidebar layout saved — navigation updates for every role");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    setOrder(baseRows.map((r) => r.href));
    setLabels({});
    setIcons({});
    setHidden([]);
    setRoleVis({});
    toast.info("Reset to the built-in layout — press Save to apply");
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Platform Pages &amp; Menu Manager</h1>
          <p className="mt-0.5 text-sm text-slate-500">Drag pages to reorder the sidebar, rename, re-icon and control visibility</p>
        </div>
        <Button size="sm" className="gap-1.5 rounded-lg bg-blue-500 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-blue-600" onClick={() => void save()} disabled={!canEdit || saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Menu Layout
        </Button>
      </div>

      <SectionCard
        title="Platform Pages & Menu Manager"
        icon={<GripVertical className="h-3.5 w-3.5" />}
        action={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={reset} disabled={!canEdit || saving} className="gap-1.5">
              <RotateCcw className="h-4 w-4" /> Reset
            </Button>
            <Button size="sm" onClick={() => void save()} disabled={!canEdit || saving} className="gap-1.5 bg-blue-700 text-white hover:bg-blue-800">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Menu Layout
            </Button>
          </div>
        }
      >
        <p className="mb-2 text-[11px] text-muted-foreground">
          Drag a row by its handle to reorder the sidebar. Rename labels, change icons, hide a page for everyone, or tick exactly which positions may see it (Super Admin, Admin, Manager, Team Lead, HR, Agent). Super Admin shares the Admin permission role and Team Lead shares Manager, so those pairs toggle together. Hidden-by-URL pages stay governed by the Role Menu &amp; Route Visibility Matrix.
        </p>
        {!canEdit ? <p className="mb-2 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">Read-only — only Admin or HR can change the navigation.</p> : null}

        <div className="space-y-2">
          {rows.map((r) => {
            const isHidden = hidden.includes(r.href);
            const allowed = rolesFor(r.href);
            return (
              <div
                key={r.href}
                draggable={canEdit}
                onDragStart={(e) => {
                  setDragHref(r.href);
                  e.dataTransfer.setData("text/plain", r.href);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={() => setDragHref(null)}
                onDragOver={(e) => {
                  if (dragHref && dragHref !== r.href) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const from = e.dataTransfer.getData("text/plain") || dragHref;
                  if (from) move(from, r.href);
                  setDragHref(null);
                }}
                className={cn(
                  "rounded-xl border bg-white p-3 shadow-sm transition",
                  dragHref === r.href ? "opacity-50" : "opacity-100",
                  isHidden ? "border-dashed border-slate-300 bg-slate-50" : "border-slate-200",
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <GripVertical className={cn("h-4 w-4 shrink-0 text-slate-400", canEdit && "cursor-grab")} aria-hidden="true" />
                  <Input
                    value={labels[r.href] ?? r.label}
                    disabled={!canEdit}
                    onChange={(e) => setLabels((l) => ({ ...l, [r.href]: e.target.value }))}
                    className="h-9 min-w-0 flex-1 text-sm font-semibold"
                    aria-label={`Label for ${r.label}`}
                  />
                  <select
                    value={icons[r.href] ?? r.icon}
                    disabled={!canEdit}
                    onChange={(e) => setIcons((i) => ({ ...i, [r.href]: e.target.value }))}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold"
                    aria-label={`Icon for ${r.label}`}
                  >
                    {NAV_ICON_KEYS.map((key) => (
                      <option key={key} value={key}>
                        {key}
                      </option>
                    ))}
                  </select>
                  <span className="font-mono text-[10px] text-slate-500">{r.href}</span>
                  <label className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700">
                    <input type="checkbox" checked={!isHidden} disabled={!canEdit} onChange={() => toggleHidden(r.href)} className="h-3.5 w-3.5 accent-emerald-600" />
                    {isHidden ? "Hidden" : "Shown"}
                  </label>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 pl-6">
                  <ShieldCheck className="h-3 w-3 text-slate-400" aria-hidden="true" />
                  {ROLES.map((role) => {
                    const on = allowed.includes(role.role);
                    return (
                      <button
                        key={role.label}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => toggleRole(r.href, role.role)}
                        aria-pressed={on}
                        title={`Shown to ${role.label} (${role.role})`}
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide transition",
                          on ? "border-blue-300 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-400",
                          !canEdit && "cursor-not-allowed opacity-70",
                        )}
                      >
                        {role.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>
    </div>
  );
}
