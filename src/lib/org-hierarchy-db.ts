/**
 * Org-hierarchy persistence (Node runtime — uses `pg` through Drizzle).
 *
 * Reads `users` LEFT JOIN `profiles`, preferring the canonical
 * `profiles.role` / `profiles.reports_to` and falling back to the legacy
 * `users.role` / `users.org_level` / `users.reporting_to_id` pair. Every save
 * writes BOTH places so the rest of the app (which authorises on users.role)
 * stays consistent.
 *
 * Exposed through /api/internal/side-effects so the public routes can stay on
 * the Edge runtime.
 */
import { eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { profiles, users } from "@/db/schema";
import { logAdminAudit } from "@/lib/activity-log";
import { SETTING_KEYS, getSettings, invalidateSettings, setSetting } from "@/lib/settings";
import { parseOrgVisibility, type OrgVisibility } from "@/lib/nav-layout";
import {
  ORG_LEVEL_META,
  buildOrgTree,
  positionToFields,
  visibleReportingChain,
  wouldCycle,
  type Person,
  type Position,
} from "@/lib/org-hierarchy";

const POSITIONS: Position[] = ["SUPER_ADMIN", "ADMIN", "MANAGER", "TEAM_LEAD", "HR", "AGENT"];
/** Second profiles handle used to translate profiles.reports_to (FK -> profiles.id) back to a user_id. */
const managerProfiles = alias(profiles, "manager_profiles");
const CAN_EDIT = ["ADMIN", "HR"];

/**
 * Guarantees the unique index the profiles upsert relies on for
 * `ON CONFLICT ("user_id")`. Idempotent; fail-open — if the index cannot be
 * created (e.g. legacy duplicates), the save handler falls back to an
 * explicit SELECT-then-UPDATE/INSERT instead of failing.
 */
async function ensureProfilesUserIdUniqueIndex(): Promise<void> {
  try {
    await db.execute(sql.raw(`CREATE UNIQUE INDEX IF NOT EXISTS profiles_user_id_unique_idx ON public.profiles (user_id)`));
  } catch (e) {
    console.error("[org-hierarchy] profiles_user_id_unique_idx ensure failed (fallback path will be used):", e instanceof Error ? e.message : e);
  }
}

export type OrgPayload = {
  people: Person[];
  tree: ReturnType<typeof buildOrgTree>;
  visibility: OrgVisibility;
  canEdit: boolean;
};

/** Visibility lives under the canonical key, with the legacy key as a fallback. */
export function readHierarchyVisibility(settings: Record<string, string>): OrgVisibility {
  const canonical = (settings[SETTING_KEYS.profileHierarchyVisibility] ?? "").trim();
  if (canonical) return parseOrgVisibility(canonical);
  return parseOrgVisibility(settings[SETTING_KEYS.orgProfileVisibility]);
}

export async function readOrgPeople(): Promise<Person[]> {
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      userRole: users.role,
      userLevel: users.orgLevel,
      userReportsTo: users.reportingToId,
      isActive: users.isActive,
      profileRole: profiles.role,
      profileReportsTo: profiles.reportsTo,
      // profiles.reports_to is an FK to profiles(id) — translate it back to the manager's user_id.
      profileReportsToUserId: managerProfiles.userId,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .leftJoin(managerProfiles, eq(managerProfiles.id, profiles.reportsTo))
    .orderBy(users.name);

  return rows.map((r) => {
    const profileRole = (r.profileRole ?? "").toUpperCase();
    // A profile role refines the app role; an unknown/blank value falls back.
    const role = profileRole === "SUPER_ADMIN" ? "ADMIN" : profileRole === "TEAM_LEAD" ? "MANAGER" : profileRole && POSITIONS.includes(profileRole as Position) ? r.userRole : r.userRole;
    const orgLevel = profileRole || r.userLevel || null;
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      role,
      orgLevel,
      reportingToId: (r.profileReportsToUserId ?? r.userReportsTo ?? null) as string | null,
      isActive: r.isActive,
    };
  });
}

export async function orgHierarchyPayload(canEdit: boolean): Promise<OrgPayload> {
  const people = await readOrgPeople();
  const settings = await getSettings();
  return { people, tree: buildOrgTree(people), visibility: readHierarchyVisibility(settings), canEdit };
}

type Update = { id?: string; position?: string; reportingToId?: string | null };

export async function saveOrgHierarchy(input: {
  actor: { id: string; name: string; role: string };
  updates?: Update[];
  visibility?: Partial<OrgVisibility>;
  request?: Request;
}): Promise<{ ok: true; updated: number; payload: OrgPayload } | { ok: false; status: number; error: string }> {
  if (!CAN_EDIT.includes(input.actor.role)) return { ok: false, status: 403, error: "Only Admin or HR can change the hierarchy" };

  const updates = Array.isArray(input.updates) ? input.updates : [];
  const people = await readOrgPeople();
  const byId = new Map(people.map((p) => [p.id, p]));

  for (const u of updates) {
    if (!u.id || !byId.has(u.id)) return { ok: false, status: 422, error: "Unknown person in the hierarchy update" };
    if (u.position && !POSITIONS.includes(u.position as Position)) return { ok: false, status: 422, error: "Unknown position" };
    if (u.reportingToId) {
      if (!byId.has(u.reportingToId)) return { ok: false, status: 422, error: "Reporting manager not found" };
      const next = { ...byId.get(u.id)!, reportingToId: u.reportingToId };
      if (wouldCycle(u.id, u.reportingToId, [...people.filter((p) => p.id !== u.id), next])) {
        return { ok: false, status: 422, error: "That reporting line would create a loop" };
      }
    }
  }

  // Never leave the platform without an active Admin.
  const adminsAfter = people.filter((p) => {
    const update = updates.find((u) => u.id === p.id);
    const role = update?.position ? positionToFields(update.position as Position).role : p.role;
    return role === "ADMIN" && p.isActive;
  });
  if (adminsAfter.length === 0) return { ok: false, status: 422, error: "At least one Admin must remain" };

  await ensureProfilesUserIdUniqueIndex();

  const applied: Array<{ id: string; name: string; detail: string }> = [];
  for (const u of updates) {
    const targetId = u.id;
    if (!targetId) continue;
    const person = byId.get(targetId);
    if (!person) continue;

    const userPatch: Record<string, unknown> = {};
    const profilePatch: Record<string, unknown> = {};
    const detail: string[] = [];

    if (u.position) {
      const fields = positionToFields(u.position as Position);
      if (fields.role !== person.role) detail.push(`role ${person.role} -> ${fields.role}`);
      userPatch.role = fields.role;
      userPatch.orgLevel = fields.orgLevel;
      profilePatch.role = fields.profileRole;
    }
    if (u.reportingToId !== undefined) {
      const next = u.reportingToId || null;
      if (next !== (person.reportingToId ?? null)) detail.push(`reports to ${next ? (byId.get(next)?.name ?? next) : "nobody"}`);
      userPatch.reportingToId = next;
      profilePatch.reportsTo = next;
    }
    if (Object.keys(userPatch).length === 0 && Object.keys(profilePatch).length === 0) continue;

    if (Object.keys(userPatch).length) await db.update(users).set(userPatch).where(eq(users.id, targetId));
    if (Object.keys(profilePatch).length) {
      // Only the required/changed fields — never untouched columns or explicit
      // defaults. Raw SQL keeps the payload to (user_id, role?, reports_to?, updated_at).
      // NOTE: profiles.reports_to has FK profiles_reports_to_fkey -> profiles(id),
      // so the manager's USER id must be translated to their profiles.id first.
      const now = new Date();
      const hasReports = "reportsTo" in profilePatch;
      const roleVal = typeof profilePatch.role === "string" ? profilePatch.role : null;
      let reportsToProfileId: string | null = null;
      if (hasReports && profilePatch.reportsTo) {
        const reportsToUserId = String(profilePatch.reportsTo);
        const [mp] = await db
          .select({ id: profiles.id })
          .from(profiles)
          .where(eq(profiles.userId, reportsToUserId))
          .limit(1);
        if (mp) {
          reportsToProfileId = mp.id;
        } else {
          const created = await db.execute<{ id: string }>(
            sql`INSERT INTO "profiles" ("user_id", "updated_at") VALUES (${reportsToUserId}, ${now}) RETURNING "id"`,
          );
          reportsToProfileId = created.rows[0]?.id ?? null;
        }
      }

      try {
        if (hasReports && roleVal) {
          await db.execute(
            sql`INSERT INTO "profiles" ("user_id", "role", "reports_to", "updated_at") VALUES (${targetId}, ${roleVal}, ${reportsToProfileId}, ${now}) ON CONFLICT ("user_id") DO UPDATE SET "role" = EXCLUDED."role", "reports_to" = EXCLUDED."reports_to", "updated_at" = EXCLUDED."updated_at"`,
          );
        } else if (hasReports) {
          await db.execute(
            sql`INSERT INTO "profiles" ("user_id", "reports_to", "updated_at") VALUES (${targetId}, ${reportsToProfileId}, ${now}) ON CONFLICT ("user_id") DO UPDATE SET "reports_to" = EXCLUDED."reports_to", "updated_at" = EXCLUDED."updated_at"`,
          );
        } else if (roleVal) {
          await db.execute(
            sql`INSERT INTO "profiles" ("user_id", "role", "updated_at") VALUES (${targetId}, ${roleVal}, ${now}) ON CONFLICT ("user_id") DO UPDATE SET "role" = EXCLUDED."role", "updated_at" = EXCLUDED."updated_at"`,
          );
        }
      } catch (upsertError) {
        // Safe fallback: if ON CONFLICT is unavailable, UPDATE the existing
        // row or INSERT a new one; surface the exact DB error if that fails too.
        const upsertMessage = upsertError instanceof Error ? upsertError.message : String(upsertError);
        try {
          const [existing] = await db
            .select({ id: profiles.id })
            .from(profiles)
            .where(eq(profiles.userId, targetId))
            .limit(1);
          if (existing) {
            const sets: Array<ReturnType<typeof sql>> = [];
            if (hasReports) sets.push(sql`"reports_to" = ${reportsToProfileId}`);
            if (roleVal) sets.push(sql`"role" = ${roleVal}`);
            sets.push(sql`"updated_at" = ${now}`);
            await db.execute(sql`UPDATE "profiles" SET ${sql.join(sets, sql`, `)} WHERE "user_id" = ${targetId}`);
          } else if (hasReports && roleVal) {
            await db.execute(
              sql`INSERT INTO "profiles" ("user_id", "role", "reports_to", "updated_at") VALUES (${targetId}, ${roleVal}, ${reportsToProfileId}, ${now})`,
            );
          } else if (hasReports) {
            await db.execute(
              sql`INSERT INTO "profiles" ("user_id", "reports_to", "updated_at") VALUES (${targetId}, ${reportsToProfileId}, ${now})`,
            );
          } else if (roleVal) {
            await db.execute(
              sql`INSERT INTO "profiles" ("user_id", "role", "updated_at") VALUES (${targetId}, ${roleVal}, ${now})`,
            );
          }
        } catch (fallbackError) {
          const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
          return {
            ok: false,
            status: 500,
            error: `profiles upsert failed for ${person.name} (${targetId}): ${upsertMessage} | fallback failed: ${fallbackMessage}`,
          };
        }
      }
    }
    applied.push({ id: targetId, name: person.name, detail: detail.join(", ") });
  }

  let visibilitySaved = false;
  if (input.visibility) {
    const next: OrgVisibility = {
      admin: Boolean(input.visibility.admin),
      manager: Boolean(input.visibility.manager),
      teamLead: Boolean(input.visibility.teamLead),
    };
    await setSetting(SETTING_KEYS.profileHierarchyVisibility, JSON.stringify(next), input.actor.id);
    // Keep the legacy alias in step so an older reader sees the same choice.
    await setSetting(SETTING_KEYS.orgProfileVisibility, JSON.stringify(next), input.actor.id);
    visibilitySaved = true;
  }

  if (applied.length || visibilitySaved) {
    await logAdminAudit({
      admin: { id: input.actor.id, name: input.actor.name, role: input.actor.role },
      action: "ORG_HIERARCHY_UPDATED",
      targetType: "org_hierarchy",
      targetId: applied.map((a) => a.name).slice(0, 10).join(", ") || "visibility",
      detail: `${applied.length} reporting line(s) updated${visibilitySaved ? " + profile visibility saved" : ""}`,
      meta: { applied, visibility: input.visibility ?? null },
      request: input.request,
    });
  }
  invalidateSettings();

  const payload = await orgHierarchyPayload(CAN_EDIT.includes(input.actor.role));
  return { ok: true, updated: applied.length, payload };
}

/** The agent portal strip — only the levels the Admin made visible. */
export async function agentReportingLine(userId: string) {
  const people = await readOrgPeople();
  const settings = await getSettings();
  const visibility = readHierarchyVisibility(settings);
  const chain = visibleReportingChain(people, userId, visibility);
  const line = (level: "admin" | "manager" | "teamLead", person: Person | null) =>
    person ? { level, label: ORG_LEVEL_META[level].label, name: person.name, role: person.role } : null;
  return {
    visibility,
    reporting: [line("teamLead", chain.teamLead), line("manager", chain.manager), line("admin", chain.admin)].filter(Boolean),
  };
}
