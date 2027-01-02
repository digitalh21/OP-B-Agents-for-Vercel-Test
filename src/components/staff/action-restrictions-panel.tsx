"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, CheckCircle2, Clock3, Loader2, Plus, RefreshCw, Save, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard, Textarea } from "@/components/ui/field";
import { cn, dateTime } from "@/lib/utils";
import {
  RESTRICTABLE_ROLES,
  RESTRICTION_STATUSES,
  type RestrictionEvent,
  type RestrictionRule,
  type RestrictionStatus,
} from "@/lib/action-restrictions";

import { safeJson } from "@/lib/safe-json";
type UserOption = { id: string; name: string; email: string; role: string };

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const res = await fetch(url, { ...init, cache: "no-store", signal: controller.signal });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    if (text) {
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { error: text.replace(/<[^>]*>/g, " ").trim().slice(0, 160) || `Unexpected response (${res.status})` };
      }
    }
    if (!res.ok) throw new Error(String(json?.error ?? `Request failed (HTTP ${res.status})`));
    return json as T;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw new Error("The server did not answer within 6 seconds");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

const STATUS_META: Record<string, { label: string; cls: string; icon: typeof Ban }> = {
  ACTIVE: { label: "Active", cls: "border-rose-200 bg-rose-50 text-rose-700", icon: Ban },
  SCHEDULED: { label: "Scheduled for disable actions", cls: "border-amber-200 bg-amber-50 text-amber-700", icon: Clock3 },
  COMPLETED: { label: "Completed", cls: "border-emerald-200 bg-emerald-50 text-emerald-700", icon: CheckCircle2 },
  // Action History event names
  CREATED: { label: "Created", cls: "border-rose-200 bg-rose-50 text-rose-700", icon: Ban },
  ACTIVATED: { label: "Activated", cls: "border-rose-300 bg-rose-100 text-rose-800", icon: Ban },
  EDITED: { label: "Edited", cls: "border-blue-200 bg-blue-50 text-blue-700", icon: Clock3 },
  DELETED: { label: "Deleted", cls: "border-slate-300 bg-slate-100 text-slate-700", icon: Trash2 },
};

/**
 * Role & User-Based Read-Only Mode ("Disable Actions").
 *
 * Admin Control Panel → User Features → directly below the App Version manager.
 * Restricts by ROLE (Sales Manager / HR Manager / Team Lead / Agent — Super
 * Admin can never be locked out) or by a specific USER, with ACTIVE /
 * SCHEDULED / COMPLETED lifecycles and a full action-history table below.
 */
export function ActionRestrictionsPanel() {
  const [rules, setRules] = useState<RestrictionRule[]>([]);
  const [events, setEvents] = useState<RestrictionEvent[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [historyFilter, setHistoryFilter] = useState("ALL");
  /** Which rules are listed: live (Active + Scheduled), Completed, or everything. */
  const [ruleFilter, setRuleFilter] = useState<"LIVE" | "COMPLETED" | "ALL">("LIVE");
  const [form, setForm] = useState({
    scope: "ROLE" as "ROLE" | "USER",
    role: "AGENT",
    userId: "",
    status: "ACTIVE" as RestrictionStatus,
    startAt: "",
    endAt: "",
    reason: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await api<{ rules: RestrictionRule[]; events: RestrictionEvent[]; users: UserOption[] }>("/api/admin/action-restrictions");
      setRules(json.rules ?? []);
      setEvents(json.events ?? []);
      setUsers(json.users ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the read-only rules");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    const list = q ? users.filter((u) => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) : users;
    return list.slice(0, 60);
  }, [users, userQuery]);

  // "Active & Scheduled" (LIVE) is the default view; Completed rules are archived.
  const filteredRules = useMemo(
    () =>
      ruleFilter === "LIVE"
        ? rules.filter((r) => r.status === "ACTIVE" || r.status === "SCHEDULED")
        : ruleFilter === "COMPLETED"
          ? rules.filter((r) => r.status === "COMPLETED")
          : rules,
    [rules, ruleFilter],
  );
  const liveCount = rules.filter((r) => r.status === "ACTIVE" || r.status === "SCHEDULED").length;

  const filteredEvents = useMemo(
    () => (historyFilter === "ALL" ? events : events.filter((e) => e.status === historyFilter)),
    [events, historyFilter],
  );

  async function createRule() {
    if (form.scope === "ROLE" && !RESTRICTABLE_ROLES.some((r) => r.value === form.role)) {
      toast.error("Choose a restrictable role");
      return;
    }
    if (form.scope === "USER" && !form.userId) {
      toast.error("Select the user to restrict");
      return;
    }
    if (form.status === "SCHEDULED" && !form.startAt) {
      toast.error("Pick a start date & time for a scheduled restriction");
      return;
    }
    setBusy("create");
    try {
      await api("/api/admin/action-restrictions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: form.scope,
          role: form.scope === "ROLE" ? form.role : undefined,
          userId: form.scope === "USER" ? form.userId : undefined,
          status: form.status,
          startAt: form.startAt || undefined,
          endAt: form.endAt || undefined,
          reason: form.reason.trim(),
        }),
      });
      toast.success(
        form.status === "SCHEDULED"
          ? "Read-only rule scheduled"
          : form.scope === "ROLE"
            ? "Role is now read-only"
            : "User is now read-only",
      );
      setFormOpen(false);
      setForm({ scope: "ROLE", role: "AGENT", userId: "", status: "ACTIVE", startAt: "", endAt: "", reason: "" });
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the rule");
    } finally {
      setBusy(null);
    }
  }

  async function patchRule(rule: RestrictionRule, status: RestrictionStatus) {
    setBusy(`rule-${rule.id}`);
    try {
      await api("/api/admin/action-restrictions", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: rule.id, status }),
      });
      toast.success(status === "COMPLETED" ? "Restriction completed — actions restored" : `Rule set to ${status.toLowerCase()}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update the rule");
    } finally {
      setBusy(null);
    }
  }

  async function removeRule(rule: RestrictionRule) {
    if (typeof window !== "undefined" && !window.confirm("Delete this read-only rule? The target regains full access immediately.")) return;
    setBusy(`rule-${rule.id}`);
    try {
      await api(`/api/admin/action-restrictions?id=${rule.id}`, { method: "DELETE" });
      toast.success("Rule deleted");
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the rule");
    } finally {
      setBusy(null);
    }
  }

  async function removeEvent(id: number) {
    if (typeof window !== "undefined" && !window.confirm("Delete this row from the action history?")) return;
    setBusy(`event-${id}`);
    try {
      const res = await fetch(`/api/admin/action-restrictions/events?id=${id}`, { method: "DELETE" });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? "Could not delete the history entry");
      toast.success("History entry deleted");
      setEvents((cur) => cur.filter((e) => e.id !== id));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete the history entry");
    } finally {
      setBusy(null);
    }
  }

  const activeCount = rules.filter((r) => r.status === "ACTIVE").length;

  return (
    <SectionCard
      title="Role & User-Based Read-Only Mode (Disable Actions)"
      icon={<Ban className="h-3.5 w-3.5" />}
      action={
        <Badge variant={activeCount > 0 ? "danger" : "muted"}>
          {activeCount} active · {rules.filter((r) => r.status === "SCHEDULED").length} scheduled
        </Badge>
      }
    >
      <p className="mb-3 text-[11px] leading-snug text-muted-foreground">
        Lock interactive actions for a <strong>role</strong> (Sales Manager · HR Manager · Team Lead · Agent — Super
        Admin is never locked out) or one <strong>specific user</strong>. A restricted user can still view everything,
        but every mutation is rejected with a structured <code className="rounded bg-slate-100 px-1">403</code> and the
        UI disables its controls. Status options: <strong>Active</strong> and{" "}
        <strong>Scheduled for disable actions</strong> (start + optional end). A scheduled rule can be switched to
        Active instantly; every Active / Scheduled rule can be deleted (the delete is recorded in the Action History
        below, where individual history rows can also be deleted). Saved in Supabase{" "}
        <code className="rounded bg-slate-100 px-1">action_restrictions</code>; every change is audited to Turso.
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant={formOpen ? "outline" : "default"} onClick={() => setFormOpen((v) => !v)}>
          {formOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />} {formOpen ? "Close" : "New read-only rule"}
        </Button>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Refresh
        </Button>
      </div>

      {error ? (
        <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-semibold text-rose-700">{error}</p>
      ) : null}

      {formOpen ? (
        <div className="mb-3 rounded-xl border bg-slate-50/70 p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label>Restrict by</Label>
              <NativeSelect
                value={form.scope}
                onChange={(e) => setForm({ ...form, scope: e.target.value as "ROLE" | "USER" })}
              >
                <option value="ROLE">By Role</option>
                <option value="USER">By Specific User</option>
              </NativeSelect>
            </div>

            {form.scope === "ROLE" ? (
              <div className="space-y-1">
                <Label>Role</Label>
                <NativeSelect value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                  {RESTRICTABLE_ROLES.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </NativeSelect>
                <p className="text-[10px] text-muted-foreground">Super Admin can never be restricted.</p>
              </div>
            ) : (
              <div className="space-y-1 sm:col-span-2">
                <Label>User (search by name or email)</Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input value={userQuery} onChange={(e) => setUserQuery(e.target.value)} placeholder="Search users…" className="pl-8" />
                </div>
                <NativeSelect value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })} className="mt-1">
                  <option value="">— select user —</option>
                  {filteredUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} · {u.email} ({u.role})
                    </option>
                  ))}
                </NativeSelect>
              </div>
            )}

            <div className="space-y-1">
              <Label>Status</Label>
              <NativeSelect value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as RestrictionStatus })}>
                {RESTRICTION_STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label>{form.status === "SCHEDULED" ? "Start at *" : "Start at (optional)"}</Label>
              <Input type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>End at (optional)</Label>
              <Input type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} />
            </div>
            <div className="space-y-1 sm:col-span-2 lg:col-span-3">
              <Label>Reason</Label>
              <Textarea rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Why are actions being disabled? (visible in the history log)" maxLength={500} />
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={busy === "create"} onClick={() => void createRule()}>
              {busy === "create" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              {form.status === "SCHEDULED" ? "Schedule restriction" : "Apply read-only"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {/* ---------------- current rules ---------------- */}
      {/* ── Active & Scheduled rules (default view) ─────────────────────────── */}
      <p className="mb-1 text-xs font-extrabold text-slate-800">
        Active &amp; Scheduled rules ({liveCount})
      </p>
      {/* Rule list filters — Active and Scheduled rules stay visible side by side. */}
      <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter rules">
        {(["LIVE", "COMPLETED", "ALL"] as const).map((f) => {
          const n = f === "LIVE" ? liveCount : f === "COMPLETED" ? rules.filter((r) => r.status === "COMPLETED").length : rules.length;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setRuleFilter(f)}
              aria-pressed={ruleFilter === f}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[10px] font-bold",
                ruleFilter === f ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
              )}
            >
              {f === "LIVE" ? "Active & Scheduled" : f === "COMPLETED" ? "Completed" : "All"} ({n})
            </button>
          );
        })}
      </div>

      {loading && rules.length === 0 ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading rules…
        </p>
      ) : filteredRules.length === 0 ? (
        <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-xs text-muted-foreground">
          {rules.length === 0
            ? "No read-only rules yet — every role can perform actions."
            : ruleFilter === "LIVE"
              ? "No Active or Scheduled read-only rules right now."
              : "No rules in this view."}
        </p>
      ) : (
        <ul className="space-y-2">
          {filteredRules.map((r) => {
            const meta = STATUS_META[r.status] ?? STATUS_META.ACTIVE!;
            const Icon = meta.icon;
            const label = r.scope === "USER" ? `User · ${r.userLabel ?? r.userId ?? ""}` : `Role · ${RESTRICTABLE_ROLES.find((x) => x.value === r.role)?.label ?? r.role}`;
            return (
              <li key={r.id} className="rounded-xl border bg-white p-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold">
                      <span className="truncate">{label}</span>
                      <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold", meta.cls)}>
                        <Icon className="h-3 w-3" aria-hidden /> {meta.label}
                      </span>
                    </p>
                    {r.startAt || r.endAt ? (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Window: {r.startAt ? dateTime(r.startAt) : "now"} → {r.endAt ? dateTime(r.endAt) : "until restored"}
                      </p>
                    ) : null}
                    {r.reason ? <p className="mt-0.5 break-words text-[11px] text-slate-600">Reason: {r.reason}</p> : null}
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      Created by {r.createdByName ?? "Admin"} · {dateTime(r.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    {/* A Scheduled rule gets an explicit Activate button; an Active
                        rule can be completed/restored; a Completed one can be
                        re-activated. Every rule can be deleted (the delete lands in
                        the Action History below). */}
                    {r.status === "SCHEDULED" ? (
                      <Button size="xs" disabled={busy === `rule-${r.id}`} onClick={() => void patchRule(r, "ACTIVE")}>
                        {busy === `rule-${r.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3" />} Activate Now
                      </Button>
                    ) : null}
                    {r.status !== "COMPLETED" ? (
                      <Button size="xs" variant="outline" disabled={busy === `rule-${r.id}`} onClick={() => void patchRule(r, "COMPLETED")}>
                        {busy === `rule-${r.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3" />} Restore / Complete Now
                      </Button>
                    ) : (
                      <Button size="xs" variant="outline" disabled={busy === `rule-${r.id}`} onClick={() => void patchRule(r, "ACTIVE")}>
                        Re-activate
                      </Button>
                    )}
                    <Button size="xs" variant="ghost" disabled={busy === `rule-${r.id}`} onClick={() => void removeRule(r)} aria-label="Delete rule">
                      <Trash2 className="h-3 w-3 text-rose-600" /> Delete
                    </Button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* ---------------- action history ---------------- */}
      <div className="mt-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-extrabold text-slate-800">Action history ({events.length})</p>
          <div className="flex gap-1.5" role="group" aria-label="Filter history">
            {["ALL", "CREATED", "ACTIVATED", "SCHEDULED", "EDITED", "DELETED", "COMPLETED"].map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setHistoryFilter(f)}
                aria-pressed={historyFilter === f}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-[10px] font-bold",
                  historyFilter === f ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600",
                )}
              >
                {f === "ALL" ? "All" : (STATUS_META[f]?.label ?? f)}
              </button>
            ))}
          </div>
        </div>
        {filteredEvents.length === 0 ? (
          <p className="rounded-lg border border-dashed px-2.5 py-3 text-center text-xs text-muted-foreground">No history entries yet.</p>
        ) : (
          <div className="scroll-x rounded-xl border">
            <table className="w-full min-w-[720px] border-collapse text-left text-xs">
              <thead className="bg-slate-50">
                <tr>
                  {["Target Role / User", "Status", "Schedule Window", "Reason", "Changed By", "Timestamp", ""].map((h) => (
                    <th key={h} className="whitespace-nowrap p-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredEvents.map((e) => (
                  <tr key={e.id} className="border-t">
                    <td className="p-2 font-semibold">{e.targetLabel || "—"}</td>
                    <td className="p-2">{STATUS_META[e.status]?.label ?? e.status}</td>
                    <td className="p-2 whitespace-nowrap text-[11px] text-muted-foreground">
                      {e.scheduleStart || e.scheduleEnd
                        ? `${e.scheduleStart ? dateTime(e.scheduleStart) : "now"} → ${e.scheduleEnd ? dateTime(e.scheduleEnd) : "until restored"}`
                        : "immediate"}
                    </td>
                    <td className="max-w-[200px] p-2 text-[11px] text-slate-600">
                      <span className="line-clamp-2 break-words">{e.reason || "—"}</span>
                    </td>
                    <td className="p-2 text-[11px]">{e.changedByName ?? "Admin"}</td>
                    <td className="whitespace-nowrap p-2 text-[11px] text-muted-foreground">{dateTime(e.createdAt)}</td>
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => void removeEvent(e.id)}
                        disabled={busy === `event-${e.id}`}
                        aria-label={`Delete history entry ${e.id}`}
                        title="Delete this history row"
                        className="rounded-md border border-slate-200 p-1 text-slate-500 hover:border-rose-200 hover:bg-rose-50 disabled:opacity-40"
                      >
                        {busy === `event-${e.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3 text-rose-600" />}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
