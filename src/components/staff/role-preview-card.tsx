"use client";

import { useMemo, useState } from "react";
import { Eye } from "lucide-react";
import { Badge, SectionCard } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import { MENU_MATRIX, canSeeMenu, parseMenuVisibility } from "@/lib/menu-visibility";

const ROLES = [
  { role: "ADMIN", label: "Admin" },
  { role: "MANAGER", label: "Management" },
  { role: "HR", label: "HR" },
  { role: "AGENT", label: "Agent / User" },
] as const;

/**
 * "Preview as Role" for the Lead Features tab: pick a role and see exactly
 * which routes that role can open, using the SAME matrix + resolver
 * (`role_menu_visibility` → `canSeeMenu`) the sidebar and the route guards use.
 * Read-only — nothing here changes a setting.
 */
export function RolePreviewCard({ settings }: { settings: Record<string, string> }) {
  const [role, setRole] = useState<string>("AGENT");
  const visibility = useMemo(() => parseMenuVisibility(settings["role_menu_visibility"]), [settings]);

  const visible = useMemo(() => MENU_MATRIX.filter((m) => canSeeMenu(m.id, role, visibility)), [role, visibility]);
  const hidden = useMemo(() => MENU_MATRIX.filter((m) => !canSeeMenu(m.id, role, visibility)), [role, visibility]);

  return (
    <SectionCard
      title="Preview as Role"
      icon={<Eye className="h-3.5 w-3.5" />}
      action={
        <Badge variant="muted">
          {visible.length} of {MENU_MATRIX.length} routes visible
        </Badge>
      }
    >
      <p className="mb-2 text-[11px] leading-snug text-muted-foreground">
        Shows exactly which routes a role can open with the current{" "}
        <strong>Role Menu &amp; Route Visibility Matrix</strong> (edit it in the User Features tab). Read-only preview —
        nothing is changed here.
      </p>

      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Preview as role">
        {ROLES.map((r) => (
          <button
            key={r.role}
            type="button"
            onClick={() => setRole(r.role)}
            aria-pressed={role === r.role}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[11px] font-bold transition-colors",
              role === r.role
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white text-slate-600 hover:border-blue-300",
            )}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-2.5">
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
            Visible ({visible.length})
          </p>
          <div className="flex flex-wrap gap-1">
            {visible.map((m) => (
              <span key={`v-${m.id}`} className="rounded-md border border-emerald-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                {m.label}
              </span>
            ))}
            {visible.length === 0 ? <span className="text-[11px] text-emerald-700">No routes visible.</span> : null}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
          <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">Hidden ({hidden.length})</p>
          <div className="flex flex-wrap gap-1">
            {hidden.map((m) => (
              <span key={`h-${m.id}`} className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                {m.label}
              </span>
            ))}
            {hidden.length === 0 ? <span className="text-[11px] text-slate-500">Every route is visible for this role.</span> : null}
          </div>
        </div>
      </div>
    </SectionCard>
  );
}
