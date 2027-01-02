"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Database, Eye, EyeOff, GripVertical, Layers, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { safeJson } from "@/lib/safe-json";
import { useFeatureFlags } from "@/components/shared/feature-flags";
import { cn } from "@/lib/utils";
import {
  ADMIN_TABS,
  WIDGET_CATALOG,
  defaultTree,
  isValidWidgetTree,
  moveTab,
  moveWidget,
  normalizeTree,
  nudgeWidget,
  setWidgetEnabled,
  widgetTitle,
  widgetsForTab,
  type AdminTabKey,
  type WidgetTree,
} from "@/lib/widget-tree";

export const WIDGET_TREE_SAVED_EVENT = "ags-widget-tree-saved";

/**
 * Admin Panel Widget Tree (Agents & HR & Automation → "Admin Panel Tree").
 *
 * Shows every Admin Control Panel tab and the widgets inside it, in the same visual
 * language as "Org Hierarchy & Tree" (connector rail + cards), and lets an Admin
 * reorganise the panel without a deploy:
 *
 *   • drag a widget card onto another tab (or onto a position inside a tab) to move it,
 *   • drag within a tab, or use the ↑/↓ buttons, to reorder,
 *   • reorder whole tabs, hide/show a widget,
 *   • Save persists `{ tabs, widgets }` to `system_settings.admin_widget_tree`
 *     (PATCH /api/settings/system) and broadcasts `ags-widget-tree-saved`, which the
 *     Admin Control Panel listens to so the new order applies live — no reload.
 *
 * Drag and drop uses the native HTML5 API (no dependency, no extra bundle) and is
 * keyboard-reachable through the arrow buttons. All tree maths lives in
 * src/lib/widget-tree.ts (pure) so it stays testable.
 */
export function AdminWidgetTree() {
  const { flags } = useFeatureFlags();
  const [tree, setTree] = useState<WidgetTree>(() => normalizeTree(flags?.widgetTree ?? null));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ tab: AdminTabKey; before: string | null } | null>(null);
  const loadedFromServer = useRef(false);

  /* Authoritative copy comes from settings (flags carry it too, but the panel may be
     opened before a flag poll refreshes). */
  useEffect(() => {
    if (loadedFromServer.current || !flags) return;
    loadedFromServer.current = true;
    if (flags.widgetTree && isValidWidgetTree(JSON.stringify(flags.widgetTree))) {
      setTree(normalizeTree(flags.widgetTree));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flags?.widgetTree]);

  useEffect(() => {
    if (!flags?.widgetTree) return;
    setTree(normalizeTree(flags.widgetTree));
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(flags?.widgetTree ?? null)]);

  const patch = useCallback((next: WidgetTree) => {
    setTree(normalizeTree(next));
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/system", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates: { admin_widget_tree: JSON.stringify(tree) } }),
        cache: "no-store",
      });
      const json = (await safeJson(res)) as { ok?: boolean; error?: string };
      if (!res.ok) {
        toast.error(json?.error ?? `Could not save the layout (HTTP ${res.status})`);
        return;
      }
      window.dispatchEvent(new CustomEvent(WIDGET_TREE_SAVED_EVENT, { detail: tree }));
      setDirty(false);
      toast.success("Admin panel layout saved — applied live");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }, [tree]);

  const onDrop = useCallback(
    (tab: AdminTabKey, beforeId: string | null) => {
      const id = dragging;
      setDragging(null);
      setOver(null);
      if (!id || id === beforeId) return;
      patch(moveWidget(tree, id, { tab, before: beforeId ?? undefined, append: beforeId === null }));
    },
    [dragging, patch, tree],
  );

  const counts = useMemo(
    () => ADMIN_TABS.map((t) => ({ ...t, n: widgetsForTab(tree, t.key).length })),
    [tree],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white p-3">
        <div>
          <p className="text-sm font-extrabold text-slate-900">Admin Control Panel widget tree</p>
          <p className="text-[11px] text-muted-foreground">
            Drag a widget onto another tab or onto a position to reorder it. The layout is stored in
            <code className="mx-1 rounded bg-slate-100 px-1">system_settings.admin_widget_tree</code>
            and applied when the panel renders.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {dirty ? <span className="rounded-md bg-amber-100 px-2 py-1 text-[10px] font-bold text-amber-800">unsaved changes</span> : null}
          <Button type="button" variant="outline" size="sm" onClick={() => { setTree(defaultTree()); setDirty(true); }}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Reset
          </Button>
          <Button type="button" size="sm" onClick={() => void save()} disabled={saving || !dirty}>
            <Save className="mr-1.5 h-3.5 w-3.5" /> {saving ? "Saving…" : "Save layout"}
          </Button>
        </div>
      </div>

      {/* Tab rail — same chip style as the Org Hierarchy header */}
      <div className="flex flex-wrap items-center gap-2">
        {counts.map((t, i) => (
          <div key={t.key} className="flex items-center gap-1 rounded-lg border bg-slate-50 px-2 py-1.5">
            <Layers className="h-3.5 w-3.5 text-indigo-600" />
            <span className="text-[11px] font-bold text-slate-700">{t.label}</span>
            <span className="rounded bg-white px-1 text-[10px] font-bold text-slate-500">{t.n}</span>
            <button
              type="button"
              className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30"
              onClick={() => patch(moveTab(tree, t.key, -1))}
              disabled={i === 0}
              aria-label={`Move ${t.label} left`}
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              className="rounded p-0.5 text-slate-400 hover:bg-white hover:text-slate-700 disabled:opacity-30"
              onClick={() => patch(moveTab(tree, t.key, 1))}
              disabled={i === counts.length - 1}
              aria-label={`Move ${t.label} right`}
            >
              <ArrowDown className="h-3 w-3" />
            </button>
          </div>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {ADMIN_TABS.map((tab) => {
          const ids = widgetsForTab(tree, tab.key);
          return (
            <section
              key={tab.key}
              onDragOver={(e) => { e.preventDefault(); setOver((o) => (o?.tab === tab.key ? o : { tab: tab.key, before: null })); }}
              onDrop={() => onDrop(tab.key, null)}
              className={cn(
                "rounded-xl border bg-white p-3 transition",
                over?.tab === tab.key && dragging ? "border-indigo-400 ring-2 ring-indigo-100" : "",
              )}
            >
              <header className="mb-2 flex items-center gap-2 border-b border-dashed pb-2">
                <Database className="h-3.5 w-3.5 text-indigo-600" />
                <h3 className="text-[12px] font-extrabold uppercase tracking-wide text-slate-700">{tab.label}</h3>
                <span className="text-[10px] text-muted-foreground">{tab.hint}</span>
              </header>

              {/* tree rail, like the Org Hierarchy cards */}
              <ul className="space-y-1.5 border-l border-dashed border-slate-200 pl-3">
                {ids.map((id, index) => {
                  const st = tree.widgets[id];
                  const movedHere = st.owner !== tab.key;
                  return (
                    <li
                      key={id}
                      onDragOver={(e) => { e.preventDefault(); setOver({ tab: tab.key, before: id }); }}
                      onDrop={(e) => { e.stopPropagation(); onDrop(tab.key, id); }}
                      className={cn(
                        "group relative flex items-center gap-2 rounded-lg border bg-slate-50/70 px-2 py-1.5",
                        dragging === id ? "opacity-40" : "",
                        over?.tab === tab.key && over.before === id ? "border-indigo-400" : "border-slate-200",
                        st.enabled === false ? "opacity-60" : "",
                      )}
                    >
                      <span className="absolute -left-3 top-1/2 h-px w-2 bg-slate-200" aria-hidden />
                      <span
                        draggable
                        onDragStart={() => setDragging(id)}
                        onDragEnd={() => { setDragging(null); setOver(null); }}
                        className="cursor-grab text-slate-400 active:cursor-grabbing"
                        title="Drag to move"
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-bold text-slate-800">{widgetTitle(id)}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {movedHere ? `moved from ${tabLabel(st.owner)} · ` : ""}position {index + 1}
                        </span>
                      </span>
                      <span className="flex items-center gap-0.5">
                        <IconBtn label="Move up" disabled={index === 0} onClick={() => patch(nudgeWidget(tree, id, -1))}><ArrowUp className="h-3 w-3" /></IconBtn>
                        <IconBtn label="Move down" disabled={index === ids.length - 1} onClick={() => patch(nudgeWidget(tree, id, 1))}><ArrowDown className="h-3 w-3" /></IconBtn>
                        <IconBtn
                          label={st.enabled === false ? "Show widget" : "Hide widget"}
                          onClick={() => patch(setWidgetEnabled(tree, id, st.enabled === false))}
                        >
                          {st.enabled === false ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                        </IconBtn>
                      </span>
                      {movedHere ? <Check className="h-3 w-3 text-emerald-600" aria-label="relocated" /> : null}
                    </li>
                  );
                })}
                {ids.length === 0 ? (
                  <li className="rounded-lg border border-dashed px-2 py-3 text-center text-[11px] text-muted-foreground">
                    Drop a widget here
                  </li>
                ) : null}
              </ul>
            </section>
          );
        })}
      </div>

      <p className="text-[11px] text-muted-foreground">
        Widgets defined but not placed: {Object.keys(WIDGET_CATALOG).flatMap((k) => WIDGET_CATALOG[k as AdminTabKey]).filter((w) => !tree.widgets[w.id]).length}
      </p>
    </div>
  );
}

function tabLabel(key: AdminTabKey): string {
  return ADMIN_TABS.find((t) => t.key === key)?.label ?? key;
}

function IconBtn({ children, label, onClick, disabled }: { children: React.ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="rounded p-1 text-slate-500 transition hover:bg-white hover:text-indigo-700 disabled:opacity-30"
    >
      {children}
    </button>
  );
}
