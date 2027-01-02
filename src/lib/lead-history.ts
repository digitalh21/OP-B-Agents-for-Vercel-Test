import { db } from "@/db";
import { leadHistory } from "@/db/schema";
import { tursoConfigured } from "@/lib/turso";
import { insertAudit, systemAudit } from "@/lib/turso-audit";

export type LeadChange = {
  field: string;
  oldValue?: unknown;
  newValue?: unknown;
  changeType?: string;
  assignedTo?: string | null;
  assignedBy?: string | null;
  assignedAt?: Date | string | null;
  oldStatus?: string | null;
  newStatus?: string | null;
  note?: string | null;
};

type Actor = { id: string; role: string; name?: string | null };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const asUuid = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const m = v.match(UUID_RE);
  return m ? m[0] : null;
};
const isAssignmentField = (f: string) => /assign/i.test(f);
const isStatusField = (f: string) => /status/i.test(f);

/** Mirrors one history entry into Turso turso_audit_logs (fail-open). */
async function mirrorToTurso(opts: { leadId: number; actor: Actor; change: LeadChange }) {
  if (!tursoConfigured()) return;
  try {
    const c = opts.change;
    const isAssign = isAssignmentField(c.field);
    await insertAudit(
      systemAudit({
        actorId: opts.actor.id,
        actorName: opts.actor.name ?? null,
        actorRole: opts.actor.role,
        action: isAssign ? "LEAD_ASSIGNMENT" : isStatusField(c.field) ? "LEAD_STATUS_CHANGE" : "LEAD_FIELD_CHANGE",
        detail: `${c.field}: ${c.oldValue ?? "—"} -> ${c.newValue ?? "—"}`,
        leadId: opts.leadId,
        meta: {
          field: c.field,
          oldValue: c.oldValue ?? null,
          newValue: c.newValue ?? null,
          assigned_to: c.assignedTo ?? asUuid(c.newValue),
          assigned_by: c.assignedBy ?? opts.actor.id,
          assigned_at: c.assignedAt ? new Date(c.assignedAt).toISOString() : null,
          old_status: c.oldStatus ?? (isStatusField(c.field) ? (c.oldValue ?? null) : null),
          new_status: c.newStatus ?? (isStatusField(c.field) ? (c.newValue ?? null) : null),
          changed_by: opts.actor.id,
          changed_at: new Date().toISOString(),
        },
      }),
    );
  } catch (e) {
    console.error("[lead-history] Turso mirror failed", e);
  }
}

/**
 * Appends the staff-visible lead timeline. One row per changed field; rows
 * whose old and new values match are skipped. NEVER throws — history is
 * audit-grade but must not break the business mutation itself.
 */
export async function recordLeadHistory(opts: { leadId: number; actor: Actor; changes: LeadChange[] }) {
  const changes = opts.changes.filter((c) => String(c.oldValue ?? "") !== String(c.newValue ?? ""));
  if (changes.length === 0) return;
  const rows = changes.map((c) => {
    const assign = isAssignmentField(c.field);
    const status = isStatusField(c.field);
    return {
      leadId: opts.leadId,
      changedBy: opts.actor.id,
      changedByName: opts.actor.name ?? null,
      changedByRole: opts.actor.role,
      fieldName: c.field,
      oldValue: c.oldValue == null ? null : String(c.oldValue),
      newValue: c.newValue == null ? null : String(c.newValue),
      changeType: c.changeType ?? (assign ? "ASSIGNMENT" : status ? "STATUS_CHANGE" : "FIELD_UPDATE"),
      note: c.note ?? null,
      assignedTo: assign ? (c.assignedTo ?? asUuid(c.newValue)) : null,
      assignedBy: assign ? (c.assignedBy ?? opts.actor.id) : null,
      assignedAt: assign ? (c.assignedAt ? new Date(c.assignedAt) : new Date()) : null,
      oldStatus: status ? (c.oldStatus ?? (c.oldValue == null ? null : String(c.oldValue))) : null,
      newStatus: status ? (c.newStatus ?? (c.newValue == null ? null : String(c.newValue))) : null,
    };
  });
  try {
    await db.insert(leadHistory).values(rows);
  } catch (e) {
    console.error("[lead-history] write failed", e);
  }
  // Turso mirror (turso_audit_logs, linked by lead_id) — fail-open.
  for (const change of changes) {
    await mirrorToTurso({ leadId: opts.leadId, actor: opts.actor, change });
  }
}

/** Records one assignment event with full assigned_to / assigned_by / assigned_at tracking. */
export async function recordAssignmentHistory(opts: {
  leadId: number;
  actor: Actor;
  assignedTo: string | null;
  assignedToName?: string | null;
  assignedAt?: Date;
  oldAssignedTo?: string | null;
}) {
  await recordLeadHistory({
    leadId: opts.leadId,
    actor: opts.actor,
    changes: [
      {
        field: "assigned_to",
        oldValue: opts.oldAssignedTo ?? null,
        newValue: opts.assignedToName ?? opts.assignedTo,
        changeType: "ASSIGNMENT",
        assignedTo: opts.assignedTo,
        assignedBy: opts.actor.id,
        assignedAt: opts.assignedAt ?? new Date(),
      },
    ],
  });
}

/** Records one status transition with old_status / new_status tracking. */
export async function recordStatusHistory(opts: {
  leadId: number;
  actor: Actor;
  oldStatus: string | null;
  newStatus: string | null;
  field?: string;
}) {
  await recordLeadHistory({
    leadId: opts.leadId,
    actor: opts.actor,
    changes: [
      {
        field: opts.field ?? "status",
        oldValue: opts.oldStatus,
        newValue: opts.newStatus,
        changeType: "STATUS_CHANGE",
        oldStatus: opts.oldStatus,
        newStatus: opts.newStatus,
      },
    ],
  });
}

/** Diff a PATCH object against the stored lead row, producing timeline changes. */
export function diffLeadChanges(
  before: Record<string, unknown>,
  patch: Record<string, unknown>,
  labels?: Record<string, string>,
): LeadChange[] {
  const out: LeadChange[] = [];
  for (const [key, value] of Object.entries(patch)) {
    if (key === "updatedAt") continue;
    out.push({ field: labels?.[key] ?? key, oldValue: before[key], newValue: value });
  }
  return out;
}
