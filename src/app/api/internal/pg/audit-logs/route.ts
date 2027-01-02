export const runtime = "nodejs";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { adminAuditLogs, auditLogs, leads, profileActivityLogs, users } from "@/db/schema";
import { fail, handleError, ok, parseIntOr, methodNotAllowed } from "@/lib/api";
import { logAdminAudit } from "@/lib/activity-log";
import { ensureTables } from "@/db/bootstrap";
import { asUserId, requireStaff } from "@/lib/auth";
import { ensureSeed } from "@/lib/seed";
import { auditTotals } from "@/lib/stats-sources";

export const dynamic = "force-dynamic";

/**
 * Cross-table totals for the three KPI cards (EVENTS 24H / TOTAL EVENTS /
 * ACTION TYPES) — same numbers regardless of which log tab is open.
 * One round trip, two scans; both tables are small next to `audit_logs`.
 */
/**
 * Stats for the Audit Trail cards.
 *
 * This used to be ONE statement joining audit_logs, admin_audit_logs and
 * profile_activity_logs in a CTE plus two sub-selects, so a single missing or
 * unreadable table aborted the whole query and every stats card in the Admin
 * Control Panel errored. It also ignored reality: those events are now written
 * straight to Turso (src/lib/turso-audit.ts), so the Postgres tables are the
 * historical side of the mirror. Counts now come from src/lib/stats-sources.ts:
 * one independent query per table, Postgres first, Turso mirror as fallback,
 * 0 + a reported reason if neither answers — never a throw, never a blank panel.
 */
async function globalTotals() {
  const totals = await auditTotals();
  return {
    today: totals.today,
    total: totals.total,
    actionTypes: totals.actionTypes,
    adminTotal: totals.adminTotal,
    profileTotal: totals.profileTotal,
    // Where each figure came from, so a Turso-backed number is not read as Supabase.
    sources: totals.sources,
  };
}
export async function GET(request: Request) {
  try {
    await ensureSeed();
    await requireStaff();
    const url = new URL(request.url);
    const page = parseIntOr(url.searchParams.get("page"), 1);
    const pageSize = Math.min(parseIntOr(url.searchParams.get("pageSize"), 50), 200);
    const leadId = parseIntOr(url.searchParams.get("leadId"), 0);
    const actorId = asUserId(url.searchParams.get("actorId"));
    // Multi-select "Choose User": any of the selected actors match.
    const actorIds = url.searchParams
      .getAll("actorIds")
      .flatMap((v) => v.split(","))
      .map((v) => asUserId(v.trim()))
      .filter((v): v is string => Boolean(v));
    const action = url.searchParams.get("action") ?? "";
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const source = (url.searchParams.get("source") ?? "system").trim().toLowerCase();

    /* ------------------------------------------------------------------ */
    /* source=admin — Admin & Profile Logs                                */
    /* Union of admin_audit_logs ('admin') and profile_activity_logs      */
    /* ('profile') with a SOURCE label, paginated in SQL.                 */
    /* ------------------------------------------------------------------ */
    if (source === "admin") {
      // Combined shape. profile rows get a readable detail from note, or
      // "section · field → new_value" when there is none. meta_line carries the
      // target/section context shown under the detail (target_type · target_id ·
      // ip_address for admin rows, section · field for profile rows).
      const combined = sql`
        select id, 'admin'::text as source, action, detail, created_at, admin_id as actor_id,
               coalesce(admin_name, '') as actor_name, coalesce(admin_role, '') as actor_role,
               nullif(concat_ws(' · ', nullif(target_type, ''), nullif(target_id, ''), nullif(ip_address, '')), '') as meta_line
        from admin_audit_logs
        union all
        select id, 'profile'::text as source, action,
               coalesce(nullif(note, ''),
                        nullif(concat_ws(' · ', section, field, case when new_value is not null then concat('→ ', new_value) end), '')) as detail,
               created_at, coalesce(actor_id, user_id) as actor_id,
               coalesce(actor_name, '') as actor_name, coalesce(actor_role, '') as actor_role,
               nullif(concat_ws(' · ', nullif(section, ''), nullif(field, ''), nullif(note, '')), '') as meta_line
        from profile_activity_logs`;

      // Base predicates: which rows match user/action/date filters — source-agnostic,
      // so the All/Admin/Profile pill counts always respect the other filters.
      const conds: SQL[] = [];
      if (actorId) conds.push(sql`actor_id = ${actorId}::uuid`);
      if (actorIds.length) {
        conds.push(sql`actor_id in (${sql.join(actorIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
      }
      if (action && action !== "ALL") conds.push(sql`action = ${action}`);
      const fromDate = from ? new Date(from) : null;
      const toDate = to ? new Date(to) : null;
      if (fromDate && !Number.isNaN(fromDate.getTime())) conds.push(sql`created_at >= ${fromDate}`);
      if (toDate && !Number.isNaN(toDate.getTime())) conds.push(sql`created_at <= ${toDate}`);
      const hasBaseConds = conds.length > 0;
      const baseWhere = hasBaseConds ? sql`where ${and(...conds)}` : sql``;

      // Optional source pill filter: all | admin | profile
      const logSourceRaw = (url.searchParams.get("logSource") ?? "all").trim().toLowerCase();
      const logSource = logSourceRaw === "admin" || logSourceRaw === "profile" ? logSourceRaw : "all";
      const whereSql =
        logSource === "all" ? baseWhere : hasBaseConds ? sql`${baseWhere} and source = ${logSource}` : sql`where source = ${logSource}`;

      const [rowsRes, metaRes, actionsRes, splitRes, global] = await Promise.all([
        db.execute<{
          id: number;
          source: "admin" | "profile";
          action: string;
          detail: string | null;
          created_at: Date | string;
          actor_id: string | null;
          actor_name: string;
          actor_role: string;
          meta_line: string | null;
        }>(
          sql`with combined as (${combined})
              select * from combined ${whereSql}
              order by created_at desc, id desc
              limit ${pageSize} offset ${(page - 1) * pageSize}`,
        ),
        db.execute<{ total: number; today: number; action_types: number }>(
          sql`with combined as (${combined})
              select count(*)::int as total,
                     count(*) filter (where created_at > now() - interval '24 hours')::int as today,
                     count(distinct action)::int as action_types
              from combined ${whereSql}`,
        ),
        db.execute<{ action: string; n: number }>(
          sql`with combined as (${combined})
              select action, count(*)::int as n from combined ${whereSql}
              group by action order by count(*) desc limit 50`,
        ),
        db.execute<{ admin: number; profile: number }>(
          sql`with combined as (${combined})
              select count(*) filter (where source = 'admin')::int as admin,
                     count(*) filter (where source = 'profile')::int as profile
              from combined ${baseWhere}`,
        ),
        globalTotals(),
      ]);

      const total = Number(metaRes.rows[0]?.total ?? 0);
      const adminCount = Number(splitRes.rows[0]?.admin ?? 0);
      const profileCount = Number(splitRes.rows[0]?.profile ?? 0);
      const rows = rowsRes.rows.map((r) => ({
        id: Number(r.id),
        source: r.source,
        rowKey: `${r.source}:${r.id}`,
        action: r.action,
        detail: r.detail ?? null,
        metaLine: r.meta_line ?? null,
        createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        leadId: null as number | null,
        businessName: null as string | null,
        actorId: r.actor_id ?? null,
        actorName: r.actor_name || null,
        actorRole: r.actor_role || null,
      }));

      return ok({
        source: "admin",
        rows,
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        actions: actionsRes.rows.map((a) => ({ action: a.action, count: Number(a.n) })),
        sourceCounts: { all: adminCount + profileCount, admin: adminCount, profile: profileCount },
        logSource,
        global,
        summary: {
          today: Number(metaRes.rows[0]?.today ?? 0),
          total,
          actionTypes: Number(metaRes.rows[0]?.action_types ?? 0),
        },
      });
    }

    const filters = [];
    if (leadId) filters.push(eq(auditLogs.leadId, leadId));
    if (actorId) filters.push(eq(auditLogs.actorId, actorId));
    if (actorIds.length) filters.push(inArray(auditLogs.actorId, actorIds));
    if (action && action !== "ALL") filters.push(eq(auditLogs.action, action));
    // Inclusive date range for the Clear Audit History preview and filtering.
    const fromDate = from ? new Date(from) : null;
    const toDate = to ? new Date(to) : null;
    if (fromDate && !Number.isNaN(fromDate.getTime())) filters.push(sql`${auditLogs.createdAt} >= ${fromDate}`);
    if (toDate && !Number.isNaN(toDate.getTime())) filters.push(sql`${auditLogs.createdAt} <= ${toDate}`);

    const where = filters.length ? and(...filters) : undefined;

    const [rows, totalRow, actions, summary, actionTypesRow, global] = await Promise.all([
      db
        .select({
          id: auditLogs.id,
          action: auditLogs.action,
          detail: auditLogs.detail,
          meta: auditLogs.meta,
          createdAt: auditLogs.createdAt,
          leadId: auditLogs.leadId,
          businessName: leads.businessName,
          actorId: auditLogs.actorId,
          actorName: users.name,
          actorRole: auditLogs.actorRole,
        })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorId))
        .leftJoin(leads, eq(leads.id, auditLogs.leadId))
        .where(where)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      db.select({ value: count() }).from(auditLogs).where(where),
      db
        .select({ action: auditLogs.action, value: count() })
        .from(auditLogs)
        .groupBy(auditLogs.action)
        .orderBy(sql`count(*) desc`)
        .limit(25),
      db
        .select({
          today: sql<number>`count(*) filter (where ${auditLogs.createdAt} > now() - interval '24 hours')::int`,
          total: sql<number>`count(*)::int`,
        })
        .from(auditLogs),
      db.select({ n: sql<number>`count(distinct action)::int` }).from(auditLogs),
      globalTotals(),
    ]);

    return ok({
      rows,
      page,
      pageSize,
      total: Number(totalRow[0]?.value ?? 0),
      totalPages: Math.max(1, Math.ceil(Number(totalRow[0]?.value ?? 0) / pageSize)),
      actions: actions.map((a) => ({ action: a.action, count: Number(a.value) })),
      summary: {
        today: Number(summary[0]?.today ?? 0),
        total: Number(summary[0]?.total ?? 0),
        actionTypes: Number(actionTypesRow[0]?.n ?? 0),
      },
      global,
    });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * DELETE — remove audit HISTORY rows only.
 *
 * Body: { ids?: number[]; from?: string; to?: string; actions?: string[];
 *         actorId?: string; actorIds?: string[];
 *         adminIds?: number[]; profileIds?: number[];
 *         sources?: Array<"audit_logs"|"admin_audit_logs"|"profile_activity_logs">;
 *         preview?: boolean }
 * When adminIds/profileIds are present (the Admin & Profile Logs tab) each
 * table is constrained by its own id list — a page selection can never match
 * rows in the other table by id collision, and a table with an empty list is
 * skipped entirely.
 *
 * This touches log tables and NOTHING else: no lead, profile, balance, lock or
 * status is read or written, so purging history can never undo real data.
 *
 * A tombstone row describing the purge (criteria, per-table counts, actor, IP) is
 * written to admin_audit_logs FIRST. The tombstone lives in the same table an
 * Admin can purge, so this records intent and scope rather than being absolutely
 * tamper-proof — true immutability needs a storage-level write-once policy, which
 * is a Supabase/Postgres grant decision, not an application one.
 */
export async function DELETE(request: Request) {
  try {
    await ensureTables();
    const admin = await requireStaff();
    if (admin.role !== "ADMIN") return fail("Only an Administrator can delete audit history", 403);

    const body = (await request.json().catch(() => ({}))) as {
      ids?: unknown;
      from?: string;
      to?: string;
      actions?: unknown;
      actorId?: string;
      actorIds?: unknown;
      sources?: unknown;
      preview?: boolean;
      /** Per-table id lists — selecting rows in the Admin & Profile Logs tab. */
      adminIds?: unknown;
      profileIds?: unknown;
    };

    const toIntArray = (v: unknown): number[] =>
      Array.isArray(v) ? [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];

    const ALL_SOURCES = ["audit_logs", "admin_audit_logs", "profile_activity_logs"] as const;
    const requested = Array.isArray(body.sources) ? body.sources.filter((x): x is (typeof ALL_SOURCES)[number] => (ALL_SOURCES as readonly string[]).includes(String(x))) : [];
    const sources = requested.length ? requested : (["audit_logs"] as Array<(typeof ALL_SOURCES)[number]>);

    const ids = Array.isArray(body.ids) ? body.ids.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0) : [];
    const actions = Array.isArray(body.actions)
      ? body.actions.map((a) => String(a).trim()).filter((a) => a && a !== "ALL")
      : [];
    const actorId = asUserId(body.actorId);
    const actorIds = Array.isArray(body.actorIds)
      ? body.actorIds.map((v) => asUserId(String(v))).filter((v): v is string => Boolean(v))
      : [];
    const adminIds = toIntArray(body.adminIds);
    const profileIds = toIntArray(body.profileIds);
    const perTableMode = body.adminIds !== undefined || body.profileIds !== undefined;
    const fromDate = body.from ? new Date(body.from) : null;
    const toDate = body.to ? new Date(body.to) : null;
    if (body.from && (!fromDate || Number.isNaN(fromDate.getTime()))) return fail("From Date is not valid", 422);
    if (body.to && (!toDate || Number.isNaN(toDate.getTime()))) return fail("To Date is not valid", 422);
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) return fail("From Date must not be after To Date", 422);
    if (ids.length === 0 && adminIds.length === 0 && profileIds.length === 0 && !fromDate && !toDate && actions.length === 0 && !actorId && actorIds.length === 0) {
      return fail("Choose rows, a date range, action types or a user — refusing to purge the entire history with no criteria", 422);
    }

    /** In per-table mode each table is constrained by its OWN id list, so a page selection can never match rows in the other table by id collision. */
    const idsForTable = (name: string): number[] => {
      if (!perTableMode) return ids;
      if (name === "admin_audit_logs") return adminIds;
      if (name === "profile_activity_logs") return profileIds;
      return ids;
    };

    // Per-table WHERE clause built from the same criteria.
    const whereFor = (t: { id: PgColumn; action: PgColumn; createdAt: PgColumn; actor: PgColumn }, tableIds: number[]) => {
      const conds = [];
      if (tableIds.length) conds.push(inArray(t.id, tableIds));
      if (actions.length) conds.push(inArray(t.action, actions));
      if (actorId) conds.push(eq(t.actor, actorId));
      if (actorIds.length) conds.push(inArray(t.actor, actorIds));
      if (fromDate) conds.push(sql`${t.createdAt} >= ${fromDate}`);
      if (toDate) conds.push(sql`${t.createdAt} <= ${toDate}`);
      return conds.length ? and(...conds) : undefined;
    };

    const targets = [
      { name: "audit_logs" as const, table: auditLogs, cols: { id: auditLogs.id, action: auditLogs.action, createdAt: auditLogs.createdAt, actor: auditLogs.actorId } },
      { name: "admin_audit_logs" as const, table: adminAuditLogs, cols: { id: adminAuditLogs.id, action: adminAuditLogs.action, createdAt: adminAuditLogs.createdAt, actor: adminAuditLogs.adminId } },
      { name: "profile_activity_logs" as const, table: profileActivityLogs, cols: { id: profileActivityLogs.id, action: profileActivityLogs.action, createdAt: profileActivityLogs.createdAt, actor: profileActivityLogs.actorId } },
    ].filter((t) => sources.includes(t.name));

    // In per-table mode a table whose id list is empty is never touched — not
    // even when other (looser) criteria were supplied alongside it.
    const targetsToRun = targets.filter((t) => !perTableMode || idsForTable(t.name).length > 0);

    // Preview counts first — the UI shows these before anything is removed.
    const counts: Record<string, number> = {};
    for (const t of targets) counts[t.name] = 0;
    for (const t of targetsToRun) {
      const [row] = await db.select({ n: count() }).from(t.table).where(whereFor(t.cols, idsForTable(t.name)));
      counts[t.name] = Number(row?.n ?? 0);
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);

    if (body.preview) return ok({ preview: true, counts, total, sources });
    if (total === 0) return ok({ deleted: 0, counts, total, sources, note: "Nothing matched those criteria" });

    // Tombstone BEFORE deleting, so the purge itself is on the record.
    await logAdminAudit({
      admin: { id: admin.id, name: admin.name, role: admin.role },
      action: "AUDIT_HISTORY_PURGED",
      targetType: "audit_history",
      targetId: sources.join(","),
      detail: `Purged ${total} audit history row(s) from ${sources.join(", ")}`,
      meta: {
        counts,
        total,
        criteria: {
          ids: ids.slice(0, 200),
          adminIds: adminIds.slice(0, 500),
          profileIds: profileIds.slice(0, 500),
          actions,
          actorId: actorId ?? null,
          actorIds,
          from: fromDate ? fromDate.toISOString() : null,
          to: toDate ? toDate.toISOString() : null,
        },
      },
      request,
    });

    for (const t of targetsToRun) {
      await db.delete(t.table).where(whereFor(t.cols, idsForTable(t.name)));
    }

    return ok({ deleted: total, counts, total, sources, tombstone: "AUDIT_HISTORY_PURGED" });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, DELETE, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET", "DELETE"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "DELETE"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["GET", "DELETE"], req?.method);
}
