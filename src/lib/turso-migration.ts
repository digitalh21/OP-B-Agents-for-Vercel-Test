/**
 * Supabase -> Turso migration & storage saver (Node runtime).
 *
 * Reads the historical Audit Trail and Support & Requests rows from Supabase
 * PostgreSQL through Drizzle and copies them into Turso with
 * `INSERT OR IGNORE` keyed on the row id, so the migration is idempotent and
 * can be re-run safely.
 *
 * The purge only deletes rows it has PROVEN exist in Turso (every batch of ids
 * is checked against Turso first), and it only removes audit logs and CLOSED
 * tickets. Leads, users, slabs, settings, approvals, broadcasts — everything
 * else — are never touched.
 *
 * This module needs `pg`, so it runs on the Node runtime. The Turso side is the
 * fetch-based `@libsql/client/web` client, which works on any runtime.
 */
import { gt, inArray, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { adminAuditLogs, auditLogs, profileActivityLogs, ticketMessages, tickets, users } from "@/db/schema";
import { ensureTursoSchema, isoOrNull, tursoEnvStatus, tursoPing } from "@/lib/turso";
// Per-table, failure-isolated counts (Postgres first, Turso mirror as fallback) — this is
// what stopped the Admin Control Panel from throwing "Failed query" and rendering the
// "This page couldn't load" screen when one of the six ledgers is not present in Postgres.
import { statCount } from "@/lib/stats-sources";
import { dbSizeBytes } from "@/lib/db-dialect";
import {
  ADMIN_SOURCE,
  PROFILE_SOURCE,
  SYSTEM_SOURCE,
  auditCounts,
  existingAuditIds,
  insertAuditBatch,
  type AuditInsert,
  type AuditSource,
} from "@/lib/turso-audit";
import {
  existingTicketIds,
  insertMessagesBatch,
  insertTicketsBatch,
  messageTicketById,
  supportCounts,
  ticketNumbersById,
  type MessageRecord,
  type TicketRecord,
} from "@/lib/turso-support";

const PAGE = 500;

export type AuditCounts = Record<AuditSource, number> & { total: number };
export type SupportCounts = { tickets: number; messages: number; closedTickets: number };

export type MigrationStatus = {
  turso: { configured: boolean; connected: boolean; host: string | null; error: string | null; ms: number | null };
  supabase: { audit: AuditCounts; support: SupportCounts; databaseSizeBytes: number | null };
  tursoRows: { audit: AuditCounts; support: { tickets: number; messages: number } };
  ready: { audit: boolean; support: boolean; purge: boolean };
  checkedAt: string;
};

export type MigrationRun = {
  audit: Record<AuditSource, { read: number; inserted: number }>;
  support: { ticketsRead: number; ticketsInserted: number; messagesRead: number; messagesInserted: number; syntheticMessages: number };
  durationMs: number;
  status: MigrationStatus;
};

export type PurgeRun = {
  audit: Record<AuditSource, { deleted: number; skipped: number }>;
  support: { ticketsDeleted: number; messagesDeleted: number; openTicketsRetained: number };
  vacuum: { ok: boolean; error: string | null };
  sizeBeforeBytes: number | null;
  sizeAfterBytes: number | null;
  durationMs: number;
  status: MigrationStatus;
};

const emptyAudit = (): AuditCounts => ({ audit_logs: 0, admin_audit_logs: 0, profile_activity_logs: 0, total: 0 });

/**
 * Supabase side of the migration status.
 *
 * This used to be ONE statement with six correlated sub-selects plus
 * pg_database_size(current_database()). Because it was a single query, a single missing
 * table (helpdesk tickets and the three audit ledgers live in Turso, so a fresh project
 * genuinely does not have all of them) or a pooler that denies pg_database_size made
 * Drizzle throw "Failed query: …", migrationStatus() propagated it, the Admin route 500ed
 * and the panel rendered "This page couldn\x27t load". Now each table is counted by its own
 * guarded call through src/lib/stats-sources.ts (Postgres first, Turso mirror as the
 * fallback, 0 with a reason otherwise) and the database size is a separate probe that
 * resolves to null. Nothing in this card can fail the page any more.
 */

/** Count one table with a predicate; 0 on any failure. */
async function countWhere(table: string, where: string): Promise<number> {
  try {
    const r = await db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from "${table}" where ${where}`));
    return Number(r.rows[0]?.n ?? 0);
  } catch {
    return 0;
  }
}

/** pg_database_size is frequently denied to a pooler role — null, never a throw. */
const databaseSizeBytes = (): Promise<number | null> => dbSizeBytes();async function supabaseCounts(): Promise<{ audit: AuditCounts; support: SupportCounts; size: number | null }> {
  const [a, admin, profile, tickets, messages, closed, size] = await Promise.all([
    statCount("audit_logs"),
    statCount("admin_audit_logs"),
    statCount("profile_activity_logs"),
    statCount("tickets"),
    statCount("ticket_messages"),
    countWhere("tickets", "status in ('RESOLVED', 'REJECTED')"),
    databaseSizeBytes(),
  ]);
  const audit: AuditCounts = {
    audit_logs: a.count,
    admin_audit_logs: admin.count,
    profile_activity_logs: profile.count,
    total: a.count + admin.count + profile.count,
  };
  return {
    audit,
    support: { tickets: tickets.count, messages: messages.count, closedTickets: closed },
    size,
  };
}
/** Live side-by-side counts + whether the purge is allowed. */
export async function migrationStatus(): Promise<MigrationStatus> {
  const env = tursoEnvStatus();
  const sb = await supabaseCounts();
  const ping = env.configured ? await tursoPing() : { ok: false, ms: null, host: env.host, error: "Turso env vars missing" };

  const tursoAudit = ping.ok ? await auditCounts() : emptyAudit();
  const tursoSupport = ping.ok ? await supportCounts() : { tickets: 0, messages: 0 };

  const auditReady = ping.ok && tursoAudit.total >= sb.audit.total;
  const supportReady = ping.ok && tursoSupport.tickets >= sb.support.tickets && tursoSupport.messages >= sb.support.messages;

  return {
    turso: { configured: env.configured, connected: ping.ok, host: env.host, error: ping.error, ms: ping.ms },
    supabase: { audit: sb.audit, support: sb.support, databaseSizeBytes: sb.size },
    tursoRows: { audit: tursoAudit, support: tursoSupport },
    ready: { audit: auditReady, support: supportReady, purge: auditReady && supportReady },
    checkedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* Migrate                                                             */
/* ------------------------------------------------------------------ */

/** Name + role for a batch of user ids — denormalized onto the Turso rows. */
async function usersFor(ids: Array<string | null | undefined>): Promise<Map<string, { name: string; role: string }>> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  const out = new Map<string, { name: string; role: string }>();
  for (let i = 0; i < unique.length; i += 200) {
    const rows = await db
      .select({ id: users.id, name: users.name, role: users.role })
      .from(users)
      .where(inArray(users.id, unique.slice(i, i + 200)));
    for (const r of rows) out.set(r.id, { name: r.name, role: r.role });
  }
  return out;
}

async function migrateAuditLogs(): Promise<{ read: number; inserted: number }> {
  let lastId = 0;
  let read = 0;
  let inserted = 0;
  for (;;) {
    const rows = await db.select().from(auditLogs).where(gt(auditLogs.id, lastId)).orderBy(auditLogs.id).limit(PAGE);
    if (rows.length === 0) break;
    const people = await usersFor(rows.map((r) => r.actorId));
    const batch: AuditInsert[] = rows.map((r) => ({
      id: `${SYSTEM_SOURCE}:${r.id}`,
      actorId: r.actorId ?? null,
      actorName: r.actorId ? (people.get(r.actorId)?.name ?? null) : null,
      actorRole: r.actorRole ?? null,
      action: r.action,
      entityType: r.leadId !== null && r.leadId !== undefined ? "lead" : SYSTEM_SOURCE,
      entityId: r.leadId !== null && r.leadId !== undefined ? String(r.leadId) : null,
      details: { kind: "system", detail: r.detail ?? null, meta: r.meta ?? null, leadId: r.leadId ?? null },
      ipAddress: null,
      createdAt: isoOrNull(r.createdAt),
    }));
    inserted += await insertAuditBatch(batch);
    read += rows.length;
    lastId = rows[rows.length - 1]!.id;
  }
  return { read, inserted };
}

async function migrateAdminAuditLogs(): Promise<{ read: number; inserted: number }> {
  let lastId = 0;
  let read = 0;
  let inserted = 0;
  for (;;) {
    const rows = await db.select().from(adminAuditLogs).where(gt(adminAuditLogs.id, lastId)).orderBy(adminAuditLogs.id).limit(PAGE);
    if (rows.length === 0) break;
    const batch: AuditInsert[] = rows.map((r) => ({
      id: `${ADMIN_SOURCE}:${r.id}`,
      actorId: r.adminId,
      actorName: r.adminName ?? null,
      actorRole: r.adminRole ?? null,
      action: r.action,
      entityType: r.targetType ?? ADMIN_SOURCE,
      entityId: r.targetId ?? null,
      details: {
        kind: "admin",
        detail: r.detail ?? null,
        meta: r.meta ?? null,
        targetType: r.targetType ?? null,
        targetId: r.targetId ?? null,
        userAgent: r.userAgent ?? null,
      },
      ipAddress: r.ipAddress ?? null,
      createdAt: isoOrNull(r.createdAt),
    }));
    inserted += await insertAuditBatch(batch);
    read += rows.length;
    lastId = rows[rows.length - 1]!.id;
  }
  return { read, inserted };
}

async function migrateProfileActivityLogs(): Promise<{ read: number; inserted: number }> {
  let lastId = 0;
  let read = 0;
  let inserted = 0;
  for (;;) {
    const rows = await db.select().from(profileActivityLogs).where(gt(profileActivityLogs.id, lastId)).orderBy(profileActivityLogs.id).limit(PAGE);
    if (rows.length === 0) break;
    const batch: AuditInsert[] = rows.map((r) => ({
      id: `${PROFILE_SOURCE}:${r.id}`,
      actorId: r.actorId ?? null,
      actorName: r.actorName ?? null,
      actorRole: r.actorRole ?? null,
      action: r.action,
      entityType: PROFILE_SOURCE,
      entityId: r.userId,
      details: {
        kind: "profile",
        userId: r.userId,
        section: r.section ?? null,
        field: r.field ?? null,
        oldValue: r.oldValue ?? null,
        newValue: r.newValue ?? null,
        note: r.note ?? null,
        hidden: r.hidden,
        editedByAdmin: r.editedByAdmin,
      },
      ipAddress: null,
      createdAt: isoOrNull(r.createdAt),
    }));
    inserted += await insertAuditBatch(batch);
    read += rows.length;
    lastId = rows[rows.length - 1]!.id;
  }
  return { read, inserted };
}

async function migrateSupport(): Promise<MigrationRun["support"]> {
  let lastId = 0;
  let ticketsRead = 0;
  let ticketsInserted = 0;
  let syntheticMessages = 0;
  const ticketBodies = new Map<string, string>();

  for (;;) {
    const rows = await db.select().from(tickets).where(gt(tickets.id, lastId)).orderBy(tickets.id).limit(PAGE);
    if (rows.length === 0) break;
    const people = await usersFor(rows.map((r) => r.userId));

    // Safety: an id already in Turso with a DIFFERENT ticket number is a live row,
    // not a previous copy of this one. Halting beats silently skipping the row.
    const known = await ticketNumbersById(rows.map((r) => String(r.id)));
    const clashes = rows.filter((r) => known.has(String(r.id)) && known.get(String(r.id)) !== r.ticketNumber);
    if (clashes.length) {
      throw new Error(
        `Migration halted: ${clashes.length} Supabase ticket id(s) (${clashes.slice(0, 5).map((r) => r.id).join(", ")}${clashes.length > 5 ? "…" : ""}) already exist in Turso with different content. ` +
          "Remove the conflicting Turso rows (or migrate before creating new tickets) and run the migration again.",
      );
    }

    const batch: TicketRecord[] = rows.map((r) => {
      ticketBodies.set(String(r.id), r.details ?? "");
      const owner = people.get(r.userId);
      return {
        id: String(r.id),
        ticketNumber: r.ticketNumber,
        userId: r.userId,
        userName: owner?.name ?? null,
        userRole: owner?.role ?? null,
        subject: r.subject,
        category: r.category,
        priority: r.priority,
        status: r.status,
        attachmentUrl: r.proofUrl ?? null,
        createdAt: isoOrNull(r.createdAt) ?? new Date().toISOString(),
        updatedAt: isoOrNull(r.updatedAt) ?? new Date().toISOString(),
      };
    });
    ticketsInserted += await insertTicketsBatch(batch);
    ticketsRead += rows.length;
    lastId = rows[rows.length - 1]!.id;
  }

  let lastMsg = 0;
  let messagesRead = 0;
  let messagesInserted = 0;
  const ticketsWithMessages = new Set<string>();
  for (;;) {
    const rows = await db.select().from(ticketMessages).where(gt(ticketMessages.id, lastMsg)).orderBy(ticketMessages.id).limit(PAGE);
    if (rows.length === 0) break;
    const people = await usersFor(rows.map((r) => r.fromUserId));

    const knownMessages = await messageTicketById(rows.map((r) => String(r.id)));
    const messageClashes = rows.filter((r) => knownMessages.has(String(r.id)) && knownMessages.get(String(r.id)) !== String(r.ticketId));
    if (messageClashes.length) {
      throw new Error(
        `Migration halted: ${messageClashes.length} Supabase message id(s) already exist in Turso with different content. ` +
          "Remove the conflicting Turso rows (or migrate before creating new tickets) and run the migration again.",
      );
    }

    const batch: MessageRecord[] = rows.map((r) => {
      ticketsWithMessages.add(String(r.ticketId));
      const sender = people.get(r.fromUserId);
      return {
        id: String(r.id),
        ticketId: String(r.ticketId),
        senderId: r.fromUserId,
        senderName: sender?.name ?? null,
        senderRole: sender?.role ?? null,
        message: r.body ?? r.message ?? "",
        attachmentUrl: r.attachmentUrl ?? null,
        createdAt: isoOrNull(r.createdAt) ?? new Date().toISOString(),
      };
    });
    messagesInserted += await insertMessagesBatch(batch);
    messagesRead += rows.length;
    lastMsg = rows[rows.length - 1]!.id;
  }

  // A ticket whose thread was emptied still needs its body — keep it as the opening message.
  const orphan: MessageRecord[] = [];
  for (const [ticketId, body] of ticketBodies) {
    if (ticketsWithMessages.has(ticketId) || !body) continue;
    orphan.push({
      // Same numeric space as the ticket id (message ids are per-table), so the
      // sequence in Turso keeps counting up from the largest id.
      id: String(Number(ticketId)),
      ticketId,
      senderId: "",
      senderName: "Ticket",
      senderRole: "SYSTEM",
      message: body,
      attachmentUrl: null,
      createdAt: new Date().toISOString(),
    });
  }
  if (orphan.length) {
    messagesInserted += await insertMessagesBatch(orphan);
    syntheticMessages = orphan.length;
  }

  return { ticketsRead, ticketsInserted, messagesRead, messagesInserted, syntheticMessages };
}

export async function migrateToTurso(): Promise<MigrationRun> {
  const started = Date.now();
  const schema = await ensureTursoSchema();
  if (!schema.ok) throw new Error(schema.error ?? "Turso schema could not be created");

  const [system, admin, profile, support] = await Promise.all([
    migrateAuditLogs(),
    migrateAdminAuditLogs(),
    migrateProfileActivityLogs(),
    migrateSupport(),
  ]);

  return {
    audit: { audit_logs: system, admin_audit_logs: admin, profile_activity_logs: profile },
    support,
    durationMs: Date.now() - started,
    status: await migrationStatus(),
  };
}

/* ------------------------------------------------------------------ */
/* Purge                                                               */
/* ------------------------------------------------------------------ */

async function purgeAuditTable(source: AuditSource, table: typeof auditLogs | typeof adminAuditLogs | typeof profileActivityLogs): Promise<{ deleted: number; skipped: number }> {
  let lastId = 0;
  let deleted = 0;
  let skipped = 0;
  for (;;) {
    const rows = await db.select({ id: table.id }).from(table).where(gt(table.id, lastId)).orderBy(table.id).limit(PAGE);
    if (rows.length === 0) break;
    lastId = rows[rows.length - 1]!.id;
    const ids = rows.map((r) => r.id);
    const present = await existingAuditIds(ids.map((id) => `${source}:${id}`));
    const safe = ids.filter((id) => present.has(`${source}:${id}`));
    skipped += ids.length - safe.length;
    if (safe.length) {
      await db.delete(table).where(inArray(table.id, safe));
      deleted += safe.length;
    }
  }
  return { deleted, skipped };
}

export async function purgeFromSupabase(): Promise<PurgeRun> {
  const started = Date.now();
  const before = await migrationStatus();
  if (!before.turso.connected) throw new Error("Turso is not reachable — refusing to purge anything from Supabase");
  if (!before.ready.purge) {
    throw new Error("Turso does not yet hold every Supabase row — run “Migrate Existing Data” first.");
  }

  const audit = {
    audit_logs: await purgeAuditTable(SYSTEM_SOURCE, auditLogs),
    admin_audit_logs: await purgeAuditTable(ADMIN_SOURCE, adminAuditLogs),
    profile_activity_logs: await purgeAuditTable(PROFILE_SOURCE, profileActivityLogs),
  };

  // Support: only CLOSED tickets leave Supabase; open ones stay as a safety copy.
  let ticketsDeleted = 0;
  let messagesDeleted = 0;
  let lastId = 0;
  for (;;) {
    const rows = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(sql`${tickets.id} > ${lastId} and ${tickets.status} in ('RESOLVED', 'REJECTED')`)
      .orderBy(tickets.id)
      .limit(PAGE);
    if (rows.length === 0) break;
    lastId = rows[rows.length - 1]!.id;
    const ids = rows.map((r) => r.id);
    const present = await existingTicketIds(ids.map(String));
    const safe = ids.filter((id) => present.has(String(id)));
    if (safe.length) {
      const removed = await db.delete(ticketMessages).where(inArray(ticketMessages.ticketId, safe)).returning({ id: ticketMessages.id });
      messagesDeleted += removed.length;
      await db.delete(tickets).where(inArray(tickets.id, safe));
      ticketsDeleted += safe.length;
    }
  }

  // Reclaim disk space. Best effort: a transaction-pooler connection cannot run
  // VACUUM, in which case autovacuum reclaims the space on its own schedule.
  let vacuum = { ok: false, error: null as string | null };
  try {
    await pool.query("VACUUM (ANALYZE) audit_logs, admin_audit_logs, profile_activity_logs, tickets, ticket_messages");
    vacuum = { ok: true, error: null };
  } catch (e) {
    vacuum = { ok: false, error: e instanceof Error ? e.message.slice(0, 240) : String(e) };
  }

  const after = await migrationStatus();
  return {
    audit,
    support: {
      ticketsDeleted,
      messagesDeleted,
      openTicketsRetained: after.supabase.support.tickets - after.supabase.support.closedTickets,
    },
    vacuum,
    sizeBeforeBytes: before.supabase.databaseSizeBytes,
    sizeAfterBytes: after.supabase.databaseSizeBytes,
    durationMs: Date.now() - started,
    status: after,
  };
}
