import { db } from "@/db";
import { adminAuditLogs, profileActivityLogs } from "@/db/schema";
import { tursoConfigured } from "@/lib/turso";
import { adminAudit, insertAudit, insertAuditBatch, profileAudit } from "@/lib/turso-audit";

/**
 * Dual audit trail.
 *
 *  - `profile_activity_logs` — the USER-VISIBLE history of a profile: every
 *    change, submission, approval, lock or unlock, by the agent OR by
 *    management, with timestamp, actor, field, old value and new value. Admins
 *    may edit/hide/delete entries here.
 *  - `admin_audit_logs` — the IMMUTABLE record of everything a staff account did,
 *    including any edit or deletion of the user-visible log above. Nothing in
 *    this codebase ever UPDATEs or DELETEs from it, and no API route exposes
 *    such an operation, so the trail cannot be trimmed by the admins it records.
 *
 * Both streams are written to Turso (`turso_audit_logs`) when it is configured;
 * Postgres is the fallback when it is not, and the spillover if a Turso write
 * fails, so nothing is ever lost.
 *
 * All writers are fail-open: an audit insert must never turn a successful
 * profile write into a 500, so errors are logged and swallowed.
 */

export type Actor = { id: string; name: string; role: string };

export type ProfileSection =
  | "contact"
  | "kyc"
  | "qualification"
  | "payout"
  | "identity"
  | "account"
  | "credentials";

export type ProfileAction =
  | "UPDATED"
  | "SUBMITTED"
  | "APPROVED"
  | "REJECTED"
  | "LOCKED"
  | "UNLOCKED"
  | "STATUS_CHANGED"
  | "REUPLOAD_REQUESTED"
  | "ID_CHANGED"
  | "LOG_EDITED"
  | "LOG_DELETED";

/** Fields whose values must never be written to a log, even partially. */
const NEVER_LOG = /(password|passwordhash|secret|token|otp|pin)/i;
/** Fields shown masked (last 4 only) in both logs. */
const MASK_TAIL = /(bankaccount|bank_account|accountnumber|upi|ifsc)/i;

/** Renders a value for storage: redacted, masked or truncated plain text. */
export function safeValue(field: string | undefined, value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const name = field ?? "";
  if (NEVER_LOG.test(name)) return "[redacted]";
  const s = typeof value === "string" ? value : JSON.stringify(value);
  if (MASK_TAIL.test(name)) {
    const digits = s.replace(/\\s/g, "");
    return digits.length <= 4 ? "••••" : `••••${digits.slice(-4)}`;
  }
  return s.length > 400 ? `${s.slice(0, 400)}…` : s;
}

export type ProfileLogEntry = {
  /** whose profile this belongs to */
  userId: string;
  actor: Actor;
  action: ProfileAction | string;
  section?: ProfileSection | string;
  field?: string;
  oldValue?: unknown;
  newValue?: unknown;
  note?: string;
};

/** Appends one row to the user-visible profile activity log. */
export async function logProfileActivity(entry: ProfileLogEntry): Promise<void> {
  if (tursoConfigured()) {
    try {
      await insertAudit(
        profileAudit({
          userId: entry.userId,
          actorId: entry.actor.id,
          actorName: entry.actor.name,
          actorRole: entry.actor.role,
          action: entry.action,
          section: entry.section ?? null,
          field: entry.field ?? null,
          oldValue: safeValue(entry.field, entry.oldValue),
          newValue: safeValue(entry.field, entry.newValue),
          note: entry.note ?? null,
        }),
      );
      return;
    } catch (e) {
      console.error("[activity-log] Turso profile insert failed — spilling to Postgres:", e instanceof Error ? e.message : e);
    }
  }
  try {
    await db.insert(profileActivityLogs).values({
      userId: entry.userId,
      actorId: entry.actor.id,
      actorName: entry.actor.name,
      actorRole: entry.actor.role,
      action: entry.action,
      section: entry.section ?? null,
      field: entry.field ?? null,
      oldValue: safeValue(entry.field, entry.oldValue),
      newValue: safeValue(entry.field, entry.newValue),
      note: entry.note ?? null,
    });
  } catch (e) {
    console.error("[activity-log] profile activity insert failed", e instanceof Error ? e.message : e);
  }
}

/** Appends several field-level rows in one statement. */
export async function logProfileActivityBatch(entries: ProfileLogEntry[]): Promise<void> {
  const rows = entries.filter(Boolean);
  if (rows.length === 0) return;
  if (tursoConfigured()) {
    try {
      await insertAuditBatch(
        rows.map((entry) =>
          profileAudit({
            userId: entry.userId,
            actorId: entry.actor.id,
            actorName: entry.actor.name,
            actorRole: entry.actor.role,
            action: entry.action,
            section: entry.section ?? null,
            field: entry.field ?? null,
            oldValue: safeValue(entry.field, entry.oldValue),
            newValue: safeValue(entry.field, entry.newValue),
            note: entry.note ?? null,
          }),
        ),
      );
      return;
    } catch (e) {
      console.error("[activity-log] Turso batch insert failed — spilling to Postgres:", e instanceof Error ? e.message : e);
    }
  }
  try {
    await db.insert(profileActivityLogs).values(
      rows.map((entry) => ({
        userId: entry.userId,
        actorId: entry.actor.id,
        actorName: entry.actor.name,
        actorRole: entry.actor.role,
        action: entry.action,
        section: entry.section ?? null,
        field: entry.field ?? null,
        oldValue: safeValue(entry.field, entry.oldValue),
        newValue: safeValue(entry.field, entry.newValue),
        note: entry.note ?? null,
      })),
    );
  } catch (e) {
    console.error("[activity-log] batch insert failed", e instanceof Error ? e.message : e);
  }
}

export type AdminAuditEntry = {
  admin: Actor;
  action: string;
  targetType?: string;
  targetId?: string | number | null;
  detail?: string;
  meta?: Record<string, unknown>;
  /** when supplied, client IP and user agent are captured for the trail */
  request?: Request;
};

function requestContext(request?: Request): { ip: string | null; ua: string | null } {
  if (!request) return { ip: null, ua: null };
  const fwd = request.headers.get("x-forwarded-for");
  const ip = (fwd?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "").trim() || null;
  return { ip, ua: request.headers.get("user-agent")?.slice(0, 300) ?? null };
}

/**
 * Appends one row to the immutable admin trail. Called for EVERY staff action —
 * profile edits, approvals, locks, ID changes, and any edit/delete of a user's
 * visible activity log.
 */
export async function logAdminAudit(entry: AdminAuditEntry): Promise<void> {
  const { ip, ua } = requestContext(entry.request);
  if (tursoConfigured()) {
    try {
      await insertAudit(
        adminAudit({
          adminId: entry.admin.id,
          adminName: entry.admin.name,
          adminRole: entry.admin.role,
          action: entry.action,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId === null || entry.targetId === undefined ? null : String(entry.targetId),
          detail: entry.detail ?? null,
          meta: entry.meta ?? null,
          ipAddress: ip,
          userAgent: ua,
        }),
      );
      return;
    } catch (e) {
      console.error("[activity-log] Turso admin audit insert failed — spilling to Postgres:", e instanceof Error ? e.message : e);
    }
  }
  try {
    await db.insert(adminAuditLogs).values({
      adminId: entry.admin.id,
      adminName: entry.admin.name,
      adminRole: entry.admin.role,
      action: entry.action,
      targetType: entry.targetType ?? null,
      targetId: entry.targetId === null || entry.targetId === undefined ? null : String(entry.targetId),
      detail: entry.detail ?? null,
      meta: entry.meta ?? null,
      ipAddress: ip,
      userAgent: ua,
    });
  } catch (e) {
    console.error("[activity-log] admin audit insert failed", e instanceof Error ? e.message : e);
  }
}
