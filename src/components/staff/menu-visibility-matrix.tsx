"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, LayoutGrid, Loader2, Lock, Save } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, SectionCard } from "@/components/ui/field";
import {
  MENU_GROUPS,
  MENU_MATRIX,
  canSeeMenu,
  parseMenuVisibility,
  serializeMenuVisibility,
  type MenuEntry,
  type MenuVisibility,
} from "@/lib/menu-visibility";
import { cn } from "@/lib/utils";

/**
 * Role Menu & Route Visibility Matrix — every page in the app, every role.
 *
 * Rows are grouped (Overview / Agent workspace / Leads / Team & payouts /
 * Operations / Administration) and cover ALL 27 routes under src/app/(app),
 * including the ones that are reachable by URL but not linked in the sidebar.
 *
 * ADMIN is toggleable everywhere EXCEPT the Admin Control Panel, which is pinned
 * visible. That single pin is the escape hatch: without it, hiding /settings from
 * ADMIN would be an unrecoverable lockout. The pin is enforced in three places —
 * this UI, parse/serialize, and canSeeMenu() on the server.
 *
 * Enforcement is server-side: each page calls requireMenuAccess() before it
 * renders, so a hidden route redirects with no content leaked — including while
 * an Admin is using Switch as User, because the guard reads the active session
 * role.
 */

const ROLE_COLUMNS = [
  { role: "ADMIN", label: "Admin" },
  { role: "HR", label: "HR" },
  { role: "MANAGER", label: "Manager" },
  { role: "AGENT", label: "Telecaller Agent" },
] as const;

const PREVIEW_ROLES = [
  { role: "ADMIN", label: "Admin" },
  { role: "HR", label: "HR" },
  { role: "MANAGER", label: "Manager" },
  { role: "AGENT", label: "Telecaller Agent" },
] as const;

export function MenuVisibilityMatrix({
  settings,
  canEdit,
  onPatch,
}: {
  settings: Record<string, string>;
  canEdit: boolean;
  onPatch: (updates: Record<string, string>) => Promise<void>;
}) {
  const stored = useMemo(() => parseMenuVisibility(settings["role_menu_visibility"]), [settings]);
  const [draft, setDraft] = useState<MenuVisibility>(stored);
  const [previewRole, setPreviewRole] = useState<string>("AGENT");
  const [busy, setBusy] = useState(false);

  const dirty = serializeMenuVisibility(draft) !== serializeMenuVisibility(stored);

  /** Is this cell locked? Only the pinned Admin Control Panel row, for ADMIN. */
  const isLocked = (entry: MenuEntry, role: string) => Boolean(entry.pinnedForAdmin) && role === "ADMIN";

  const allowedFor = (entry: MenuEntry, role: string): boolean => {
    if (isLocked(entry, role)) return true;
    return (draft[entry.id] ?? entry.defaultRoles).includes(role);
  };

  function toggle(entry: MenuEntry, role: string) {
    if (isLocked(entry, role)) return;
    const current = draft[entry.id] ?? entry.defaultRoles;
    const next = current.includes(role) ? current.filter((r) => r !== role) : [...current, role];
    setDraft({ ...draft, [entry.id]: next });
  }

  function resetRow(entry: MenuEntry) {
    const next = { ...draft };
    delete next[entry.id];
    setDraft(next);
  }

  function resetAll() {
    setDraft({});
  }

  const router = useRouter();
  async function save() {
    setBusy(true);
    try {
      await onPatch({ role_menu_visibility: serializeMenuVisibility(draft) });
      router.refresh();
      toast.success("Menu visibility saved — sidebars and route guards apply immediately");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save menu visibility");
    } finally {
      setBusy(false);
    }
  }

  const previewItems = MENU_MATRIX.filter((m) => canSeeMenu(m.id, previewRole, draft));
  const hiddenCount = MENU_MATRIX.length - previewItems.length;

  return (
    <SectionCard
      title={`Role Menu & Route Visibility Matrix (${MENU_MATRIX.length} routes)`}
      icon={<LayoutGrid className="h-3.5 w-3.5" />}
      action={
        <div className="flex items-center gap-2">
          {dirty ? <Badge variant="warn">Unsaved changes</Badge> : null}
          <Button size="xs" variant="ghost" disabled={busy || !canEdit || Object.keys(draft).length === 0} onClick={resetAll}>
            Reset all
          </Button>
          <Button size="xs" disabled={busy || !canEdit || !dirty} onClick={() => void save()}>
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />} Save matrix
          </Button>
        </div>
      }
    >
      <p className="mb-2 text-[11px] leading-snug text-muted-foreground">
        Every page in the CRM, toggleable per role. Hiding a menu removes the sidebar link{" "}
        <strong>and</strong> blocks the URL — each page checks this matrix server-side before it renders, so typing the
        address directly redirects away. Applies to the active session role, including while an Admin uses{" "}
        <strong>Switch as User</strong>. The <strong>Admin Control Panel is pinned visible for Admin</strong> so a mistake
        is always reversible.
      </p>

      {/* ---- Preview as Role ---- */}
      <div className="mb-3 rounded-xl border bg-slate-50/60 p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            <Eye className="h-3.5 w-3.5" /> Preview as Role
          </span>
          {PREVIEW_ROLES.map((r) => (
            <button
              key={r.role}
              type="button"
              onClick={() => setPreviewRole(r.role)}
              className={cn(
                "rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition",
                previewRole === r.role ? "border-blue-300 bg-blue-50 text-blue-700" : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50",
              )}
            >
              {r.label}
            </button>
          ))}
          <span className="ml-auto text-[10px] text-muted-foreground">
            {previewItems.length} visible · {hiddenCount} hidden
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {previewItems.length === 0 ? (
            <span className="text-[11px] text-muted-foreground">No routes visible for this role.</span>
          ) : (
            previewItems.map((m) => (
              <span key={m.id} className="rounded-lg border bg-white px-2 py-1 text-[10px] font-semibold text-slate-700">
                {m.label}
                <span className="ml-1 font-mono text-[9px] text-muted-foreground">{m.href}</span>
              </span>
            ))
          )}
        </div>
      </div>

      {/* ---- the matrix, grouped ---- */}
      <div className="overflow-x-auto rounded-lg border thin-scroll">
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead className="bg-slate-50 text-[10px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Route / menu item</th>
              {ROLE_COLUMNS.map((c) => (
                <th key={c.role} className="px-2 py-2 text-center">
                  {c.label}
                </th>
              ))}
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {MENU_GROUPS.map((group) => {
              const entries = MENU_MATRIX.filter((m) => m.group === group);
              if (entries.length === 0) return null;
              return (
                <>
                  <tr key={`g-${group}`} className="bg-slate-100/70">
                    <td colSpan={ROLE_COLUMNS.length + 2} className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-600">
                      {group}
                    </td>
                  </tr>
                  {entries.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/60">
                      <td className="px-3 py-2">
                        <p className="font-semibold">{m.label}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">
                          {m.href} <span className="text-slate-400">· {m.id}</span>
                        </p>
                        {m.hint ? <p className="mt-0.5 max-w-md text-[10px] leading-snug text-muted-foreground">{m.hint}</p> : null}
                      </td>
                      {ROLE_COLUMNS.map((c) => {
                        const on = allowedFor(m, c.role);
                        const locked = isLocked(m, c.role);
                        return (
                          <td key={c.role} className="px-2 py-2 text-center">
                            <button
                              type="button"
                              disabled={!canEdit || locked}
                              onClick={() => toggle(m, c.role)}
                              title={
                                locked
                                  ? "Pinned: Admin always keeps the Admin Control Panel"
                                  : `${on ? "Hide" : "Show"} ${m.label} for ${c.label}`
                              }
                              className={cn(
                                "inline-flex min-w-[4.5rem] items-center justify-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold transition",
                                on ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-400",
                                locked ? "cursor-not-allowed opacity-90" : "cursor-pointer hover:brightness-95",
                              )}
                            >
                              {locked ? <Lock className="h-2.5 w-2.5" /> : null}
                              {on ? "Visible" : "Hidden"}
                            </button>
                          </td>
                        );
                      })}
                      <td className="px-2 py-2 text-right">
                        <Button size="xs" variant="ghost" disabled={!canEdit || !(m.id in draft)} onClick={() => resetRow(m)}>
                          Reset
                        </Button>
                      </td>
                    </tr>
                  ))}
                </>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
        “Reset” drops that row&apos;s override so it falls back to its built-in default. Saved as JSON to{" "}
        <code className="font-mono">system_settings.role_menu_visibility</code> in live Supabase; sidebars re-poll within
        ~20 seconds and route guards apply on the next request.
      </p>
    </SectionCard>
  );
}
