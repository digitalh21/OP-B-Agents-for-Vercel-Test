/**
 * Server-side Read-Only enforcement ("Disable Actions").
 *
 * ONE function — `assertWritable(user)` — decides whether a mutation may
 * proceed. It returns a structured 403 JSON `Response` when the user's role or
 * account is locked, or `null` when the write is allowed. Super Admin (ADMIN)
 * is always exempt.
 *
 * Fail-open: if the rules table cannot be read (fresh database, cold pool) the
 * write is allowed — a read-only lock must never take the CRM down.
 */
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { actionRestrictions } from "@/db/schema";
import { fail } from "@/lib/api";
import {
  READ_ONLY_MESSAGE,
  activeRestrictionFor,
  type RestrictionRule,
  type RestrictionScope,
  type RestrictionStatus,
} from "@/lib/action-restrictions";

/** Reads the rule set (shared by the guard, the admin API and the banner). */
export async function loadRestrictionRules(): Promise<RestrictionRule[]> {
  try {
    const rows = await db.select().from(actionRestrictions).orderBy(desc(actionRestrictions.id)).limit(200);
    return rows.map((r) => ({
      id: r.id,
      scope: (r.scope === "USER" ? "USER" : "ROLE") as RestrictionScope,
      role: r.role ?? null,
      userId: r.userId ?? null,
      status: (["ACTIVE", "SCHEDULED", "COMPLETED"].includes(String(r.status)) ? r.status : "ACTIVE") as RestrictionStatus,
      startAt: r.startAt ? new Date(r.startAt).toISOString() : null,
      endAt: r.endAt ? new Date(r.endAt).toISOString() : null,
      reason: r.reason ?? "",
      createdByName: r.createdByName ?? null,
      createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
      updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}

/** The rule currently locking this identity, or null. */
export async function activeRestrictionForUser(who: { userId?: string | null; role?: string | null }): Promise<RestrictionRule | null> {
  if (String(who.role ?? "").toUpperCase() === "ADMIN") return null;
  const rules = await loadRestrictionRules();
  return activeRestrictionFor(rules, who);
}

/**
 * Returns a 403 JSON Response when this user is locked, otherwise null.
 * Usage:  const blocked = await assertWritable(user); if (blocked) return blocked;
 */
export async function assertWritable(user: { id?: string | null; role?: string | null } | null | undefined): Promise<Response | null> {
  if (!user) return null;
  const rule = await activeRestrictionForUser({ userId: user.id ?? null, role: user.role ?? null });
  if (!rule) return null;
  return fail(READ_ONLY_MESSAGE, 403, { readOnly: true, reason: rule.reason || undefined });
}
