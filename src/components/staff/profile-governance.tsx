"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, History, IdCard, Lock, Loader2, Mail, Pencil, ShieldCheck, Trash2, Unlock } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Input, Label, NativeSelect, SectionCard } from "@/components/ui/field";
import { dateTime } from "@/lib/utils";
import type { SectionStatus } from "@/lib/profile-locks";
import { safeJson } from "@/lib/safe-json";

/**
 * Approve & Lock governance + Profile Activity Log.
 *
 * Rendered for Management/Admin on both the agent's own profile and the
 * management mirror view. Lock state is enforced SERVER-SIDE by
 * PATCH /api/agent/profile (a locked section returns 423 for the account owner);
 * the controls here are how staff apply and release those locks.
 *
 * The activity log below is the USER-VISIBLE trail. Admins may edit or delete
 * entries — but every such edit/delete is written first to the immutable
 * `admin_audit_logs` table, which nothing in this app can update or delete.
 */

const STATUSES: SectionStatus[] = ["Pending", "Approved", "Rejected", "Reupload"];

export type SectionLock = { locked: boolean; status?: SectionStatus; lockedBy?: string | null; lockedAt?: string | null };

export type ActivityRow = {
  id: string;
  action: string;
  section: string | null;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  note: string | null;
  actorName: string | null;
  actorRole: string | null;
  hidden: boolean;
  editedByAdmin: boolean;
  createdAt: string | null;
};

export type GovernanceProps = {
  targetUserId: string;
  targetName: string;
  customUserId: string | null;
  companyEmail: string | null;
  personalEmail: string;
  idCardEmail: "company" | "personal";
  locks: {
    contact: SectionLock;
    kyc: SectionLock;
    qualification: SectionLock;
    payout: SectionLock;
  } | null;
  activityLog: ActivityRow[];
  /** re-reads the profile after a write so every panel updates in place */
  onReload: () => Promise<void> | void;
};

const SECTION_LABEL: Record<string, string> = {
  contact: "Contact Numbers",
  kyc: "KYC Documents",
  qualification: "Qualification & Marksheets",
  payout: "Bank / UPI Details",
};

/**
 * One "Approve & Lock" bar per profile section.
 *
 * Rendered INSIDE the section it governs (Contact Numbers, KYC Documents,
 * Qualification & Marksheets, Bank / UPI Details) and titled with that section's
 * own name rather than repeating the agent's name — so it is unambiguous which
 * widget the lock belongs to. Lock state, the "Approved & Locked" badge with its
 * timestamp, the status dropdown and the Approve & Lock / Unlock button are all
 * unchanged; only the header and placement moved.
 */
export function SectionLockBar({
  section,
  lock,
  busy,
  onToggle,
  onStatus,
}: {
  section: keyof typeof SECTION_LABEL;
  lock: SectionLock;
  busy: boolean;
  onToggle: (next: boolean) => void;
  onStatus: (status: SectionStatus) => void;
}) {
  const hasStatus = section !== "payout";
  const label = SECTION_LABEL[section];
  return (
    <SectionCard
      title={`Approve & Lock — ${label}`}
      icon={<ShieldCheck className="h-3.5 w-3.5" />}
      action={
        lock.locked ? (
          <Badge variant="success">
            <Lock className="h-2.5 w-2.5" /> Approved &amp; Locked
          </Badge>
        ) : (
          <Badge variant="warn">
            <Unlock className="h-2.5 w-2.5" /> Editable by user
          </Badge>
        )
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[10px] leading-snug text-muted-foreground">
          {lock.locked ? (
            <>
              Locked{lock.lockedAt ? ` ${dateTime(lock.lockedAt)}` : ""} — these fields are read-only for the user.
              Only Management can unlock or set the status back to Pending / Reupload.
            </>
          ) : (
            <>The user can still edit this section. Approve &amp; Lock to freeze it after verification.</>
          )}
          {hasStatus && lock.status ? (
            <>
              {" "}
              Status: <strong className="text-slate-700">{lock.status}</strong>
            </>
          ) : null}
        </p>

        {hasStatus ? (
          <NativeSelect
            aria-label={`${label} status`}
            className="w-32 text-[11px]"
            disabled={busy}
            value={lock.status ?? "Pending"}
            onChange={(e) => onStatus(e.target.value as SectionStatus)}
          >
            {STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </NativeSelect>
        ) : null}

        <Button
          size="xs"
          variant={lock.locked ? "outline" : "success"}
          disabled={busy}
          onClick={() => onToggle(!lock.locked)}
          className="shrink-0"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : lock.locked ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
          {lock.locked ? "Unlock" : "Approve & Lock"}
        </Button>
      </div>
    </SectionCard>
  );
}

export function ProfileGovernance({
  targetUserId,
  targetName,
  customUserId,
  companyEmail,
  personalEmail,
  idCardEmail,
  locks,
  activityLog,
  onReload,
}: GovernanceProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [code, setCode] = useState(customUserId ?? "");
  const [company, setCompany] = useState(companyEmail ?? "");
  const [cardEmail, setCardEmail] = useState<"company" | "personal">(idCardEmail);
  const [editingNote, setEditingNote] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [rows, setRows] = useState<ActivityRow[]>(activityLog);

  useEffect(() => setRows(activityLog), [activityLog]);
  useEffect(() => setCode(customUserId ?? ""), [customUserId]);
  useEffect(() => setCompany(companyEmail ?? ""), [companyEmail]);
  useEffect(() => setCardEmail(idCardEmail), [idCardEmail]);

  const patch = useCallback(
    async (body: Record<string, unknown>, label: string) => {
      setBusy(label);
      try {
        const res = await fetch("/api/agent/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, userId: targetUserId }),
        });
        const json = (await safeJson(res)) as { error?: string };
        if (!res.ok) throw new Error(json?.error ?? `${label} failed (${res.status})`);
        toast.success(`${label} saved`);
        await onReload();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : `${label} failed`);
      } finally {
        setBusy(null);
      }
    },
    [targetUserId, onReload],
  );

  async function logAction(id: string, method: "PATCH" | "DELETE", body?: Record<string, unknown>) {
    setBusy(`log-${id}`);
    try {
      const res = await fetch(`/api/profile-activity${method === "DELETE" ? `?id=${encodeURIComponent(id)}` : ""}`, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "PATCH" ? JSON.stringify({ id, ...body }) : undefined,
      });
      const json = (await safeJson(res)) as { error?: string };
      if (!res.ok) throw new Error(json?.error ?? `Action failed (${res.status})`);
      toast.success(method === "DELETE" ? "Entry deleted — recorded in the immutable admin trail" : "Entry updated");
      await onReload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {/* ---------------- Admin-only identity ---------------- */}
      <SectionCard title="Identity — Admin only" icon={<IdCard className="h-3.5 w-3.5" />}>
        <div className="grid gap-3 lg:grid-cols-3">
          <div className="space-y-1">
            <Label>Custom User ID (ID card)</Label>
            <div className="flex gap-1.5">
              <Input
                value={code}
                disabled={busy !== null}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 32))}
                placeholder="AGS-1001"
                className="font-mono"
              />
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                disabled={busy !== null || code.trim() === (customUserId ?? "")}
                onClick={() => void patch({ customUserId: code.trim() }, "Custom User ID")}
              >
                <Pencil className="h-3.5 w-3.5" />
              </Button>
            </div>
            <p className="text-[10px] leading-snug text-muted-foreground">
              Replaces the long UUID on the Digital ID Card and profile badges. Must be unique.
            </p>
          </div>

          <div className="space-y-1">
            <Label>Company email</Label>
            <div className="flex gap-1.5">
              <Input
                type="email"
                value={company}
                disabled={busy !== null}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="name@autogrowthsystems.com"
              />
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                disabled={busy !== null || company.trim() === (companyEmail ?? "")}
                onClick={() => void patch({ companyEmail: company.trim() }, "Company email")}
              >
                <Mail className="h-3.5 w-3.5" />
              </Button>
            </div>
            <p className="text-[10px] leading-snug text-muted-foreground">
              Agents can <strong>see</strong> this but never edit it. Their personal/login email is{" "}
              <span className="font-mono">{personalEmail}</span> and is governed by the{" "}
              <code className="font-mono">allow_email_change</code> toggle.
            </p>
          </div>

          <div className="space-y-1">
            <Label>Email shown on the ID card</Label>
            <NativeSelect
              value={cardEmail}
              disabled={busy !== null}
              onChange={(e) => {
                const next = e.target.value as "company" | "personal";
                setCardEmail(next);
                void patch({ idCardEmail: next }, "ID card email");
              }}
            >
              <option value="company">Company email</option>
              <option value="personal">Personal email</option>
            </NativeSelect>
            <p className="text-[10px] leading-snug text-muted-foreground">
              {cardEmail === "company" ? companyEmail || "(no company email set — falls back to personal)" : personalEmail}
            </p>
          </div>
        </div>
      </SectionCard>

      {/* ---------------- Profile Activity Log ---------------- */}
      <SectionCard
        title={`Profile Activity Log (${rows.length})`}
        icon={<History className="h-3.5 w-3.5" />}
        action={<Badge variant="muted">Admin can edit / delete</Badge>}
      >
        {rows.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-6 text-center text-[11px] text-muted-foreground">
            No profile activity recorded yet. Every change, approval, lock and unlock is written here automatically.
          </p>
        ) : (
          <div className="max-h-96 space-y-1.5 overflow-y-auto thin-scroll">
            {rows.map((r) => (
              <div
                key={r.id}
                className={`rounded-lg border px-2.5 py-2 ${r.hidden ? "border-dashed bg-slate-50 opacity-70" : "bg-white"}`}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={r.action === "LOCKED" || r.action === "APPROVED" ? "success" : r.action === "UNLOCKED" || r.action === "REJECTED" ? "warn" : "muted"}>
                    {r.action}
                  </Badge>
                  {r.section ? <span className="text-[10px] font-semibold text-muted-foreground">{SECTION_LABEL[r.section] ?? r.section}</span> : null}
                  {r.field ? <code className="font-mono text-[10px] text-slate-600">{r.field}</code> : null}
                  {r.hidden ? <Badge variant="danger">hidden from user</Badge> : null}
                  {r.editedByAdmin ? <Badge variant="warn">edited by Admin</Badge> : null}
                  <span className="ml-auto text-[10px] text-muted-foreground">
                    {r.actorName ?? "system"} {r.actorRole ? `(${r.actorRole})` : ""} · {r.createdAt ? dateTime(r.createdAt) : ""}
                  </span>
                </div>

                {(r.oldValue !== null || r.newValue !== null) && (
                  <p className="mt-1 break-words text-[10px] text-slate-600">
                    <span className="font-mono text-rose-600 line-through">{r.oldValue ?? "(empty)"}</span>
                    <span className="mx-1 text-muted-foreground">→</span>
                    <span className="font-mono text-emerald-700">{r.newValue ?? "(empty)"}</span>
                  </p>
                )}

                {editingNote === r.id ? (
                  <div className="mt-1.5 flex gap-1.5">
                    <Input value={noteDraft} autoFocus onChange={(e) => setNoteDraft(e.target.value)} placeholder="Admin note" className="text-[11px]" />
                    <Button size="xs" disabled={busy !== null} onClick={() => void logAction(r.id, "PATCH", { note: noteDraft })}>
                      Save
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => setEditingNote(null)}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {r.note ? <span className="text-[10px] italic text-muted-foreground">“{r.note}”</span> : null}
                    <span className="ml-auto flex gap-1">
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() => {
                          setEditingNote(r.id);
                          setNoteDraft(r.note ?? "");
                        }}
                      >
                        <Pencil className="h-3 w-3" /> Edit
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() => void logAction(r.id, "PATCH", { hidden: !r.hidden })}
                      >
                        {r.hidden ? <BadgeCheck className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                        {r.hidden ? "Unhide" : "Hide"}
                      </Button>
                      <Button size="xs" variant="ghost" className="text-rose-600" disabled={busy !== null} onClick={() => void logAction(r.id, "DELETE")}>
                        <Trash2 className="h-3 w-3" /> Delete
                      </Button>
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="mt-2 text-[10px] leading-snug text-muted-foreground">
          Edits and deletions here are permitted for Admin/Management, but each one is first written to the immutable{" "}
          <code className="font-mono">admin_audit_logs</code> table with the full original row, your name, IP and user
          agent. That table has no update or delete path anywhere in this application.
        </p>
      </SectionCard>
    </>
  );
}
