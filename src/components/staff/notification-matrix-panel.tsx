"use client";

import { useMemo, useState } from "react";
import { BellRing, Loader2, MessageSquare, RotateCcw, Save, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, SectionCard } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import {
  DEFAULT_NOTIFICATION_MATRIX,
  MATRIX_ROLES,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  parseNotificationMatrix,
  serializeNotificationMatrix,
  type MatrixRole,
  type NotificationFeature,
  type NotificationRoleMatrix,
} from "@/lib/notification-matrix";

/**
 * Admin Control Panel -> Master Notifications, Popups & Banners Control Center.
 *
 * For EVERY notification event category and EVERY popup / banner channel:
 *   - a Global master ON/OFF switch, and
 *   - per-role enable checkboxes for the 5 roles
 *     (Super Admin · Sales Manager · HR Manager · Team Lead · Agent).
 *
 * Saved as `system_settings.notification_role_matrix`; the audit trail row is
 * written to Turso by the settings API. The matrix is the CEILING for the
 * per-user preferences on /notifications (Settings tab).
 */
export function NotificationMatrixPanel({
  value,
  canEdit,
  busy,
  onSave,
}: {
  value: string;
  canEdit: boolean;
  busy: boolean;
  onSave: (next: string) => Promise<void>;
}) {
  const saved = useMemo(() => serializeNotificationMatrix(parseNotificationMatrix(value)), [value]);
  const [matrix, setMatrix] = useState<NotificationRoleMatrix>(() => parseNotificationMatrix(value));
  const [savedJson, setSavedJson] = useState(saved);

  // Re-sync when the server value changes (e.g. after a save or another admin).
  if (saved !== savedJson && !busy) {
    setSavedJson(saved);
    setMatrix(parseNotificationMatrix(saved));
  }

  const dirty = serializeNotificationMatrix(matrix) !== savedJson;

  function toggleGlobal(key: string) {
    setMatrix((cur) => ({ ...cur, [key]: { ...cur[key]!, enabled: !cur[key]!.enabled } }));
  }

  function toggleRole(key: string, role: MatrixRole) {
    setMatrix((cur) => {
      const entry = cur[key]!;
      const roles = entry.roles.includes(role) ? entry.roles.filter((r) => r !== role) : [...entry.roles, role];
      return { ...cur, [key]: { ...entry, roles } };
    });
  }

  function setAllRoles(key: string, on: boolean) {
    setMatrix((cur) => ({ ...cur, [key]: { ...cur[key]!, roles: on ? MATRIX_ROLES.map((r) => r.key) : [] } }));
  }

  function resetDefaults() {
    setMatrix(parseNotificationMatrix(""));
    toast.info("Defaults restored in the editor — press Save to apply");
  }

  function renderRow(f: NotificationFeature) {
    const entry = matrix[f.key] ?? { enabled: true, roles: [] };
    const on = entry.enabled !== false;
    return (
      <div key={f.key} className="border-b py-2.5 last:border-b-0">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
              {f.label}
              {f.critical ? (
                <span title="Critical system channel — a user preference cannot mute it">
                  <Badge variant="warn">critical</Badge>
                </span>
              ) : null}
              {!on ? <Badge variant="muted">globally off</Badge> : entry.roles.length === 0 ? <Badge variant="danger">no roles</Badge> : null}
            </p>
            <p className="text-[11px] leading-snug text-muted-foreground">{f.description}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={`${f.label} global master switch`}
            disabled={!canEdit}
            onClick={() => toggleGlobal(f.key)}
            className={cn(
              "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50",
              on ? "border-emerald-600 bg-emerald-600" : "border-slate-300 bg-slate-200",
            )}
          >
            <span className={cn("inline-flex h-5 w-5 items-center justify-center rounded-full bg-white shadow transition-transform", on ? "translate-x-[22px]" : "translate-x-0.5")} />
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {MATRIX_ROLES.map((r) => {
            const checked = entry.roles.includes(r.key);
            return (
              <label
                key={`${f.key}-${r.key}`}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors",
                  !on && "opacity-50",
                  checked ? "border-blue-300 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-500",
                )}
                title={`${r.label} — ${checked ? "enabled" : "disabled"}`}
              >
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-blue-600"
                  checked={checked}
                  disabled={!canEdit}
                  onChange={() => toggleRole(f.key, r.key)}
                  aria-label={`${f.label} for ${r.label}`}
                />
                {r.label}
              </label>
            );
          })}
          {canEdit ? (
            <span className="ml-auto flex gap-1">
              <button type="button" className="rounded px-1.5 py-0.5 text-[10px] font-bold text-blue-700 hover:bg-blue-50" onClick={() => setAllRoles(f.key, true)}>
                All
              </button>
              <button type="button" className="rounded px-1.5 py-0.5 text-[10px] font-bold text-slate-600 hover:bg-slate-100" onClick={() => setAllRoles(f.key, false)}>
                None
              </button>
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <SectionCard
      title="Master Notifications, Popups & Banners Control Center"
      icon={<BellRing className="h-3.5 w-3.5" />}
      action={<Badge variant={dirty ? "warn" : "muted"}>{dirty ? "Unsaved changes" : "Saved"}</Badge>}
    >
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        Every notification event and every popup / banner channel, each with a <strong>Global master switch</strong> and{" "}
        <strong>per-role enable</strong> checkboxes. Delivery is allowed only when{" "}
        <strong>Global ON AND Role enabled AND User preference ON</strong> — users can further narrow their own alerts on{" "}
        <a href="/notifications?tab=settings" className="font-semibold text-blue-600 underline">Notifications → Settings</a>,
        but can never widen what you allow here. Critical channels (Strict Lock, Management Lock, Maintenance) ignore the
        user preference. Saved in <code className="rounded bg-slate-100 px-1">notification_role_matrix</code>; changes are
        audited to Turso.
      </p>

      <div className="rounded-xl border bg-white">
        <div className="flex items-center gap-1.5 border-b bg-slate-50 px-2.5 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
          <MessageSquare className="h-3.5 w-3.5" /> Notification events ({NOTIFICATION_EVENTS.length})
        </div>
        <div className="px-2.5">{NOTIFICATION_EVENTS.map(renderRow)}</div>
      </div>

      <div className="mt-3 rounded-xl border bg-white">
        <div className="flex items-center gap-1.5 border-b bg-slate-50 px-2.5 py-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
          <ShieldAlert className="h-3.5 w-3.5" /> Popup &amp; banner channels ({NOTIFICATION_CHANNELS.length})
        </div>
        <div className="px-2.5">{NOTIFICATION_CHANNELS.map(renderRow)}</div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={!canEdit || busy || !dirty}
          onClick={() => {
            const next = serializeNotificationMatrix(matrix);
            void onSave(next).then(() => setSavedJson(next));
          }}
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save notification matrix
        </Button>
        <Button size="sm" variant="outline" disabled={!canEdit || busy} onClick={resetDefaults}>
          <RotateCcw className="h-3.5 w-3.5" /> Reset to defaults
        </Button>
        {dirty ? (
          <Button size="sm" variant="ghost" onClick={() => setMatrix(parseNotificationMatrix(savedJson))}>
            Discard
          </Button>
        ) : null}
        <span className="text-[11px] text-muted-foreground">
          Defaults: all events ON for every role; Management Lock Popups limited to management roles.
        </span>
      </div>
    </SectionCard>
  );
}

export { DEFAULT_NOTIFICATION_MATRIX };
