/**
 * Live request counts (Node runtime — reads Supabase through Drizzle and, for
 * support tickets, Turso through the Edge-safe HTTP client).
 *
 * Shared by the Edge route /api/request-counts (via the Node bridge) so the
 * sidebar badges and the colour-coded tab badges can never disagree.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { tickets } from "@/db/schema";
import { ZERO_COUNT, type QueueCount } from "@/lib/request-queues";
import { tursoConfigured } from "@/lib/turso";
import { ticketStatusCounts } from "@/lib/turso-support";

export type SupportCounts = { open: number; inProgress: number; waiting: number; resolved: number; rejected: number; completed: number; total: number };
export type NotificationCounts = { unread: number; total: number };

const EMPTY_SUPPORT: SupportCounts = { open: 0, inProgress: 0, waiting: 0, resolved: 0, rejected: 0, completed: 0, total: 0 };
const EMPTY_NOTIFICATIONS: NotificationCounts = { unread: 0, total: 0 };

/** pending + total for one queue table (table + predicate are fixed literals). */
async function queueCount(table: string, where = ""): Promise<QueueCount> {
  const res = await db.execute<{ pending: number; total: number }>(
    sql.raw(`select count(*) filter (where status = 'PENDING')::int as pending, count(*)::int as total from "${table}"${where ? ` where ${where}` : ""}`),
  );
  const row = res.rows[0];
  return { pending: Number(row?.pending ?? 0), total: Number(row?.total ?? 0) };
}

async function supportCounts(userId: string | null): Promise<SupportCounts> {
  if (tursoConfigured()) return ticketStatusCounts(userId).catch(() => EMPTY_SUPPORT);
  const [row] = await db
    .select({
      open: sql<number>`count(*) filter (where ${tickets.status} = 'OPEN')::int`,
      inProgress: sql<number>`count(*) filter (where ${tickets.status} = 'IN_PROGRESS')::int`,
      waiting: sql<number>`count(*) filter (where ${tickets.status} = 'WAITING_AGENT')::int`,
      resolved: sql<number>`count(*) filter (where ${tickets.status} = 'RESOLVED')::int`,
      rejected: sql<number>`count(*) filter (where ${tickets.status} = 'REJECTED')::int`,
      total: sql<number>`count(*)::int`,
    })
    .from(tickets)
    .where(userId ? eq(tickets.userId, userId) : undefined);
  const resolved = Number(row?.resolved ?? 0);
  const rejected = Number(row?.rejected ?? 0);
  return {
    open: Number(row?.open ?? 0),
    inProgress: Number(row?.inProgress ?? 0),
    waiting: Number(row?.waiting ?? 0),
    resolved,
    rejected,
    completed: resolved + rejected,
    total: Number(row?.total ?? 0),
  };
}

async function notificationCounts(userId: string): Promise<NotificationCounts> {
  try {
    const res = await db.execute<{ unread: number; total: number }>(
      sql.raw(`
        select
          count(*) filter (where coalesce(n.is_read,false)=false and nr.seen_at is null and n.read_at is null)::int as unread,
          count(*)::int as total
        from notifications n
        left join notification_receipts nr on nr.notification_id = n.id and nr.user_id = '${userId.replace(/'/g, "''")}'
        where n.target_user_id = '${userId.replace(/'/g, "''")}' or (n.target_user_id is null)
      `)
    );
    const row = res.rows[0] as any;
    return { unread: Number(row?.unread ?? 0), total: Number(row?.total ?? 0) };
  } catch {
    return EMPTY_NOTIFICATIONS;
  }
}

export async function requestCountsFor(userId: string, staff: boolean) {
  const [support, notifications] = await Promise.all([supportCounts(staff ? null : userId), notificationCounts(userId)]);
  const supportQueue: QueueCount = { pending: support.open + support.inProgress + support.waiting, total: support.total };
  const checkedAt = new Date().toISOString();

  if (!staff) {
    return {
      staff: false,
      approvals: { deals: ZERO_COUNT, payouts: ZERO_COUNT, total: 0 },
      submissions: { corrections: ZERO_COUNT, leadRequests: ZERO_COUNT, replaces: ZERO_COUNT, historyAccess: ZERO_COUNT, leadErrors: ZERO_COUNT, support: supportQueue, total: supportQueue.pending },
      support,
      notifications,
      checkedAt,
    };
  }

  const [deals, payouts, corrections, leadRequests, replaces, historyAccess, leadErrors] = await Promise.all([
    queueCount("deal_approvals"),
    queueCount("withdrawals"),
    queueCount("correction_requests"),
    queueCount("lead_requests", "kind = 'NEW_LEADS'"),
    queueCount("lead_requests", "kind = 'REPLACE_LEAD'"),
    queueCount("history_access_requests"),
    queueCount("lead_error_reports"),
  ]);

  return {
    staff: true,
    approvals: { deals, payouts, total: deals.pending + payouts.pending },
    submissions: {
      corrections,
      leadRequests,
      replaces,
      historyAccess,
      leadErrors,
      support: supportQueue,
      total: corrections.pending + leadRequests.pending + replaces.pending + historyAccess.pending + leadErrors.pending + supportQueue.pending,
    },
    support,
    notifications,
    checkedAt,
  };
}
