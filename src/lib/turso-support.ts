/**
 * Support & Requests storage on Turso — `turso_support_tickets`,
 * `turso_support_messages` (+ `turso_support_reads` for "new reply" badges).
 *
 * Tickets and their private 1-on-1 thread live entirely in Turso. File bytes
 * stay on Backblaze B2; only the file URL is stored here, exactly as before.
 *
 * Ids are numeric strings so the existing UI (`id: number`) and URLs
 * (`?id=123`) keep working; migrated rows simply keep their Postgres serial.
 *
 * Edge-safe: imports only `@/lib/turso`.
 */
import { computeQueueNo, firstQueueNumber, nextQueueNumber, queueStepMinutes } from "@/lib/request-queue";

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
import { isoNow, num, str, tursoBatch, tursoQuery, tursoRun, type InValue, type Row } from "@/lib/turso";

/**
 * One unified Helpdesk — complaints and support merged, no separate sub-tabs.
 * The first four are the canonical choices in the New Ticket selector; the rest
 * stay mapped so older rows keep a readable label.
 */
export const TICKET_CATEGORIES = [
  { value: "GENERAL_SUPPORT", label: "General Support" },
  { value: "COMPLAINT", label: "Complaint" },
  { value: "TECHNICAL", label: "Technical Issue" },
  { value: "PAYOUT_QUERY", label: "Payout Query" },
  { value: "ACCESS_ISSUE", label: "Access Issue" },
  { value: "LEAD_ISSUE", label: "Lead Issue" },
  { value: "DATA_CORRECTION", label: "Data Correction" },
  { value: "OTHER", label: "Other / legacy" },
] as const;

export const TICKET_STATUSES = ["OPEN", "IN_PROGRESS", "WAITING_AGENT", "RESOLVED", "REJECTED"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const isTicketStatus = (v: unknown): v is TicketStatus => (TICKET_STATUSES as readonly string[]).includes(String(v));

/** A closed ticket is one that can be deleted / purged from Supabase. */
export const isClosedStatus = (status: string | null | undefined) => status === "RESOLVED" || status === "REJECTED";

export type TicketRecord = {
  initialQueueNo?: number | null;
  queueStepMinutes?: number | null;
  queueOverride?: number | null;
  targetUserId?: string | null;
  id: string;
  ticketNumber: string;
  userId: string;
  userName: string | null;
  userRole: string | null;
  subject: string;
  category: string;
  priority: string;
  status: string;
  attachmentUrl: string | null;
  createdAt: string;
  updatedAt: string;
};

export type MessageRecord = {
  id: string;
  ticketId: string;
  senderId: string;
  senderName: string | null;
  senderRole: string | null;
  message: string;
  attachmentUrl: string | null;
  createdAt: string;
};

/** Shape the Support desk UI already consumes. */
export type TicketView = {
  id: number;
  ticketNumber: string;
  userId: string;
  leadId: null;
  category: string;
  subject: string;
  details: string;
  proofUrl: string | null;
  status: string;
  priority: string;
  resolution: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  agentName: string | null;
  agentRole: string | null;
  agentEmail: null;
  messages: number;
  unread: number;
  /** Dynamic request queue (computed client-side from the two stored values). */
  initialQueueNo: number | null;
  queueStepMinutes: number | null;
  queueOverride: number | null;
  targetUserId: string | null;
};

export type MessageView = {
  id: number;
  fromUserId: string;
  body: string;
  attachmentUrl: string | null;
  createdAt: string;
  senderName: string | null;
  senderRole: string | null;
};

export type TicketCounts = { open: number; inProgress: number; waiting: number; resolved: number; rejected: number; completed: number; total: number };

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const TICKET_COLUMNS = "id, ticket_number, user_id, user_name, user_role, subject, category, priority, status, attachment_url, created_at, updated_at, initial_queue_no, queue_step_minutes, queue_override, target_user_id";
const MESSAGE_COLUMNS = "id, ticket_id, sender_id, sender_name, sender_role, message, attachment_url, created_at";

const ticketRecord = (r: Row): TicketRecord => ({
  id: str(r, "id") ?? "",
  ticketNumber: str(r, "ticket_number") ?? "",
  userId: str(r, "user_id") ?? "",
  userName: str(r, "user_name"),
  userRole: str(r, "user_role"),
  subject: str(r, "subject") ?? "",
  category: str(r, "category") ?? "OTHER",
  priority: str(r, "priority") ?? "NORMAL",
  status: str(r, "status") ?? "OPEN",
  attachmentUrl: str(r, "attachment_url"),
  createdAt: str(r, "created_at") ?? "",
  updatedAt: str(r, "updated_at") ?? "",
  initialQueueNo: numOrNull(r.initial_queue_no),
  queueStepMinutes: numOrNull(r.queue_step_minutes),
  queueOverride: numOrNull(r.queue_override),
  targetUserId: str(r, "target_user_id"),
});

const messageRecord = (r: Row): MessageRecord => ({
  id: str(r, "id") ?? "",
  ticketId: str(r, "ticket_id") ?? "",
  senderId: str(r, "sender_id") ?? "",
  senderName: str(r, "sender_name"),
  senderRole: str(r, "sender_role"),
  message: str(r, "message") ?? "",
  attachmentUrl: str(r, "attachment_url"),
  createdAt: str(r, "created_at") ?? "",
});

/**
 * Small numeric string ids, continuing the Postgres serials of migrated rows.
 * Keeps `?id=<number>` URLs valid and stays inside a 32-bit integer, which
 * matters because the ticket id is still handed to Postgres side effects
 * (decision notices store it in an `integer` column).
 */
async function nextId(table: "turso_support_tickets" | "turso_support_messages"): Promise<string> {
  // Live ids start at 1,000,000,001 so they can never collide with the small
  // Postgres serials that migrated rows keep, and still fit a 32-bit integer.
  // NOTE: SQLite's two-argument max() is a SCALAR function — it does not
  // aggregate, so `MAX(a, b) + 1` returned one row per table row (and 0 on an
  // empty table, colliding on the primary key). Use the aggregate form and
  // coalesce AFTER aggregating.
  const rs = await tursoQuery(`SELECT COALESCE(MAX(CAST(id AS INTEGER)), 1000000000) + 1 AS next FROM ${table}`);
  return String(num(rs.rows[0] ?? ({} as Row), "next"));
}

/** id -> ticket_number for the given ids (migration conflict detection). */
export async function ticketNumbersById(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const rs = await tursoQuery({ sql: `SELECT id, ticket_number FROM turso_support_tickets WHERE id IN (${chunk.map(() => "?").join(", ")})`, args: chunk });
    for (const r of rs.rows) out.set(str(r, "id") ?? "", str(r, "ticket_number") ?? "");
  }
  return out;
}

/** id -> ticket_id for the given message ids (migration conflict detection). */
export async function messageTicketById(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const rs = await tursoQuery({ sql: `SELECT id, ticket_id FROM turso_support_messages WHERE id IN (${chunk.map(() => "?").join(", ")})`, args: chunk });
    for (const r of rs.rows) out.set(str(r, "id") ?? "", str(r, "ticket_id") ?? "");
  }
  return out;
}

/** Two concurrent writers can race for the same id — retry on a primary-key clash. */
const isConflict = (e: unknown): boolean =>
  e instanceof Error && /constraint|unique|primary key/i.test(`${e.message} ${(e as { code?: string }).code ?? ""}`);

const toNumeric = (id: string): number => {
  const n = Number(id);
  return Number.isFinite(n) ? n : 0;
};

async function nextTicketNumber(): Promise<string> {
  for (let i = 0; i < 8; i += 1) {
    const candidate = `TKT-${Math.floor(10000 + Math.random() * 89999)}`;
    const rs = await tursoQuery({ sql: "SELECT id FROM turso_support_tickets WHERE ticket_number = ? LIMIT 1", args: [candidate] });
    if (rs.rows.length === 0) return candidate;
  }
  return `TKT-${Date.now().toString().slice(-6)}`;
}

function view(t: TicketRecord, details: string, messages: number, unread: number): TicketView {
  return {
    id: toNumeric(t.id),
    ticketNumber: t.ticketNumber,
    userId: t.userId,
    leadId: null,
    category: t.category,
    subject: t.subject,
    details,
    proofUrl: t.attachmentUrl,
    status: t.status,
    priority: t.priority,
    resolution: null,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    resolvedAt: isClosedStatus(t.status) ? t.updatedAt : null,
    agentName: t.userName,
    agentRole: t.userRole,
    agentEmail: null,
    messages,
    unread,
    initialQueueNo: t.initialQueueNo ?? null,
    queueStepMinutes: t.queueStepMinutes ?? null,
    queueOverride: t.queueOverride ?? null,
    targetUserId: t.targetUserId ?? null,
  };
}

const messageView = (m: MessageRecord): MessageView => ({
  id: toNumeric(m.id),
  fromUserId: m.senderId,
  body: m.message,
  attachmentUrl: m.attachmentUrl,
  createdAt: m.createdAt,
  senderName: m.senderName,
  senderRole: m.senderRole,
});

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

const TICKET_SELECT = `
  SELECT ${TICKET_COLUMNS},
    (SELECT m.message FROM turso_support_messages m WHERE m.ticket_id = t.id ORDER BY m.created_at ASC, m.id ASC LIMIT 1) AS details,
    (SELECT COUNT(*) FROM turso_support_messages m WHERE m.ticket_id = t.id) AS message_count,
    (SELECT COUNT(*) FROM turso_support_messages m
       WHERE m.ticket_id = t.id AND m.sender_id <> ?
         AND m.created_at > COALESCE((SELECT r.last_read_at FROM turso_support_reads r WHERE r.ticket_id = t.id AND r.user_id = ?), '')) AS unread
  FROM turso_support_tickets t`;

export async function listTickets(input: { viewerId: string; isStaff: boolean; scope?: string }): Promise<{ rows: TicketView[]; counts: TicketCounts }> {
  const conds: string[] = [];
  const args: InValue[] = [input.viewerId, input.viewerId];
  if (!input.isStaff) {
    conds.push("t.user_id = ?");
    args.push(input.viewerId);
  }
  const scope = (input.scope ?? "ALL").trim().toUpperCase();
  if (scope !== "ALL" && isTicketStatus(scope)) {
    conds.push("t.status = ?");
    args.push(scope);
  }
  const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";

  const countWhere = input.isStaff ? "" : "WHERE user_id = ?";
  const countArgs = input.isStaff ? [] : [input.viewerId];

  const [rowsRs, countsRs] = await Promise.all([
    tursoQuery({ sql: `${TICKET_SELECT} ${where} ORDER BY t.updated_at DESC LIMIT 120`, args }),
    tursoQuery({
      sql: `SELECT SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS open,
                   SUM(CASE WHEN status = 'IN_PROGRESS' THEN 1 ELSE 0 END) AS in_progress,
                   SUM(CASE WHEN status = 'WAITING_AGENT' THEN 1 ELSE 0 END) AS waiting,
                   SUM(CASE WHEN status = 'RESOLVED' THEN 1 ELSE 0 END) AS resolved,
                   SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected,
                   COUNT(*) AS total
            FROM turso_support_tickets ${countWhere}`,
      args: countArgs,
    }),
  ]);

  const c = countsRs.rows[0] ?? ({} as Row);
  const resolved = num(c, "resolved");
  const rejected = num(c, "rejected");
  return {
    rows: rowsRs.rows.map((r) => {
      const t = ticketRecord(r);
      return view(t, str(r, "details") ?? "", num(r, "message_count"), num(r, "unread"));
    }),
    counts: {
      open: num(c, "open"),
      inProgress: num(c, "in_progress"),
      waiting: num(c, "waiting"),
      resolved,
      rejected,
      completed: resolved + rejected,
      total: num(c, "total"),
    },
  };
}

export async function getTicket(id: string, viewerId: string): Promise<TicketView | null> {
  const rs = await tursoQuery({ sql: `${TICKET_SELECT} WHERE t.id = ? LIMIT 1`, args: [viewerId, viewerId, id] });
  const r = rs.rows[0];
  if (!r) return null;
  return view(ticketRecord(r), str(r, "details") ?? "", num(r, "message_count"), num(r, "unread"));
}

export async function getTicketRecord(id: string): Promise<TicketRecord | null> {
  const rs = await tursoQuery({ sql: `SELECT ${TICKET_COLUMNS} FROM turso_support_tickets WHERE id = ? LIMIT 1`, args: [id] });
  const r = rs.rows[0];
  return r ? ticketRecord(r) : null;
}

export async function getMessages(ticketId: string): Promise<MessageView[]> {
  const rs = await tursoQuery({
    sql: `SELECT ${MESSAGE_COLUMNS} FROM turso_support_messages WHERE ticket_id = ? ORDER BY created_at ASC, id ASC LIMIT 200`,
    args: [ticketId],
  });
  return rs.rows.map((r) => messageView(messageRecord(r)));
}

/** Per-status ticket counts for the sidebar and tab badges (optionally one owner). */
export async function ticketStatusCounts(userId?: string | null): Promise<TicketCounts> {
  const where = userId ? "WHERE user_id = ?" : "";
  const args: InValue[] = userId ? [userId] : [];
  const rs = await tursoQuery({
    sql: `SELECT SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS open,
                 SUM(CASE WHEN status = 'IN_PROGRESS' THEN 1 ELSE 0 END) AS in_progress,
                 SUM(CASE WHEN status = 'WAITING_AGENT' THEN 1 ELSE 0 END) AS waiting,
                 SUM(CASE WHEN status = 'RESOLVED' THEN 1 ELSE 0 END) AS resolved,
                 SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END) AS rejected,
                 COUNT(*) AS total
          FROM turso_support_tickets ${where}`,
    args,
  });
  const c = rs.rows[0] ?? ({} as Row);
  const resolved = num(c, "resolved");
  const rejected = num(c, "rejected");
  return {
    open: num(c, "open"),
    inProgress: num(c, "in_progress"),
    waiting: num(c, "waiting"),
    resolved,
    rejected,
    completed: resolved + rejected,
    total: num(c, "total"),
  };
}

/** Row counts for the migration card. */
export async function supportCounts(): Promise<{ tickets: number; messages: number }> {
  const [t, m] = await Promise.all([
    tursoQuery("SELECT COUNT(*) AS n FROM turso_support_tickets"),
    tursoQuery("SELECT COUNT(*) AS n FROM turso_support_messages"),
  ]);
  return { tickets: num(t.rows[0] ?? ({} as Row), "n"), messages: num(m.rows[0] ?? ({} as Row), "n") };
}

export async function existingTicketIds(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const rs = await tursoQuery({ sql: `SELECT id FROM turso_support_tickets WHERE id IN (${chunk.map(() => "?").join(", ")})`, args: chunk });
    for (const r of rs.rows) out.add(str(r, "id") ?? "");
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

export async function markTicketRead(ticketId: string, userId: string): Promise<void> {
  await tursoRun({
    sql: "INSERT OR REPLACE INTO turso_support_reads (ticket_id, user_id, last_read_at) VALUES (?, ?, ?)",
    args: [ticketId, userId, isoNow()],
  });
}

export async function createTicket(input: {
  userId: string;
  userName: string | null;
  userRole: string | null;
  subject: string;
  category: string;
  priority: string;
  details: string;
  attachmentUrl: string | null;
  /** set when management raised the ticket on another user's behalf */
  targetUserId?: string | null;
}): Promise<{ ticket: TicketView; message: MessageView; queueNo: number }> {
  const ticketNumber = await nextTicketNumber();
  const now = isoNow();

  // ---- Dynamic Queue #: first 40–60, each further request +10…20 -----------
  let previousInitial: number | null = null;
  try {
    const last = await tursoQuery("SELECT initial_queue_no AS q FROM turso_support_tickets WHERE initial_queue_no IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1");
    const q = last.rows[0]?.q;
    previousInitial = q === null || q === undefined ? null : Number(q);
  } catch {
    previousInitial = null;
  }
  const initialQueueNo = previousInitial && Number.isFinite(previousInitial) ? nextQueueNumber(previousInitial) : firstQueueNumber();
  const stepMinutes = queueStepMinutes();
  let id = "";
  let messageId = "";

  for (let attempt = 0; attempt < 5; attempt += 1) {
    id = await nextId("turso_support_tickets");
    messageId = await nextId("turso_support_messages");
    try {
      await tursoBatch([
        {
          sql: `INSERT INTO turso_support_tickets (${TICKET_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            id,
            ticketNumber,
            input.userId,
            input.userName,
            input.userRole,
            input.subject,
            input.category,
            input.priority,
            "OPEN",
            input.attachmentUrl,
            now,
            now,
            initialQueueNo,
            stepMinutes,
            null,
            input.targetUserId ?? null,
          ],
        },
        {
          sql: `INSERT INTO turso_support_messages (${MESSAGE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [messageId, id, input.userId, input.userName, input.userRole, input.details, input.attachmentUrl, now],
        },
        {
          sql: "INSERT OR REPLACE INTO turso_support_reads (ticket_id, user_id, last_read_at) VALUES (?, ?, ?)",
          args: [id, input.userId, now],
        },
      ]);
      break;
    } catch (e) {
      if (attempt === 4 || !isConflict(e)) throw e;
    }
  }

  const ticket = await getTicket(id, input.userId);
  if (!ticket) throw new Error("Ticket could not be created in Turso");
  return {
    ticket,
    queueNo: computeQueueNo(initialQueueNo, stepMinutes, now, Date.now()) ?? initialQueueNo,
    message: {
      id: toNumeric(messageId),
      fromUserId: input.userId,
      body: input.details,
      attachmentUrl: input.attachmentUrl,
      createdAt: now,
      senderName: input.userName,
      senderRole: input.userRole,
    },
  };
}

export async function addTicketMessage(input: {
  ticketId: string;
  senderId: string;
  senderName: string | null;
  senderRole: string | null;
  message: string;
  attachmentUrl: string | null;
  /** status to move the ticket to (staff reply -> WAITING_AGENT, agent reply on a closed ticket -> OPEN) */
  nextStatus?: string | null;
}): Promise<MessageView | null> {
  const ticket = await getTicketRecord(input.ticketId);
  if (!ticket) return null;
  const now = isoNow();
  let id = "";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    id = await nextId("turso_support_messages");
    try {
      await tursoBatch([
        {
          sql: `INSERT INTO turso_support_messages (${MESSAGE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [id, input.ticketId, input.senderId, input.senderName, input.senderRole, input.message, input.attachmentUrl, now],
        },
        {
          sql: "UPDATE turso_support_tickets SET updated_at = ?, status = ? WHERE id = ?",
          args: [now, input.nextStatus ?? ticket.status, input.ticketId],
        },
        {
          sql: "INSERT OR REPLACE INTO turso_support_reads (ticket_id, user_id, last_read_at) VALUES (?, ?, ?)",
          args: [input.ticketId, input.senderId, now],
        },
      ]);
      break;
    } catch (e) {
      if (attempt === 4 || !isConflict(e)) throw e;
    }
  }
  return {
    id: toNumeric(id),
    fromUserId: input.senderId,
    body: input.message,
    attachmentUrl: input.attachmentUrl,
    createdAt: now,
    senderName: input.senderName,
    senderRole: input.senderRole,
  };
}

export async function updateTicket(
  id: string,
  patch: { status?: string | null; priority?: string | null },
): Promise<TicketRecord | null> {
  const ticket = await getTicketRecord(id);
  if (!ticket) return null;
  const status = patch.status && isTicketStatus(patch.status) ? patch.status : ticket.status;
  const priority = patch.priority ?? ticket.priority;
  await tursoRun({
    sql: "UPDATE turso_support_tickets SET status = ?, priority = ?, updated_at = ? WHERE id = ?",
    args: [status, priority, isoNow(), id],
  });
  return { ...ticket, status, priority, updatedAt: isoNow() };
}

/**
 * Management queue control: nudge a ticket's Queue # by `delta`.
 * The starting value is what is stored (`initial_queue_no`), so the displayed
 * number (and its countdown) moves immediately and survives every refresh.
 * Never drops below 1.
 */
export async function adjustTicketQueue(
  id: string,
  opts: { delta?: number; set?: number | null },
): Promise<{ initialQueueNo: number; queueNo: number; queueOverride: number | null } | null> {
  const ticket = await getTicketRecord(id);
  if (!ticket) return null;
  const step = Number(ticket.queueStepMinutes ?? 0) || queueStepMinutes();
  const shown =
    computeQueueNo(ticket.initialQueueNo ?? null, step, ticket.createdAt, Date.now(), ticket.queueOverride ?? null) ?? 50;
  const base = Number(ticket.initialQueueNo ?? 0) > 0 ? Number(ticket.initialQueueNo) : shown;

  // Absolute "Edit Queue #" (set) vs relative -1 / -5 (delta).
  const hasSet = opts.set !== undefined && opts.set !== null && Number.isFinite(Number(opts.set));
  const override = hasSet ? Math.max(1, Math.round(Number(opts.set))) : null;
  const nextInitial = hasSet ? override! : Math.max(1, base + Math.trunc(Number(opts.delta ?? -1)));

  await tursoRun({
    sql: "UPDATE turso_support_tickets SET initial_queue_no = ?, queue_step_minutes = ?, queue_override = ?, updated_at = ? WHERE id = ?",
    args: [nextInitial, step, override, isoNow(), id],
  });
  const updated = await getTicketRecord(id);
  const queueNo = hasSet
    ? override!
    : (computeQueueNo(nextInitial, step, updated?.createdAt ?? ticket.createdAt, Date.now(), null) ?? nextInitial);
  return { initialQueueNo: nextInitial, queueNo, queueOverride: override };
}

export async function deleteTicket(id: string): Promise<boolean> {
  const results = await tursoBatch([
    { sql: "DELETE FROM turso_support_messages WHERE ticket_id = ?", args: [id] },
    { sql: "DELETE FROM turso_support_reads WHERE ticket_id = ?", args: [id] },
    { sql: "DELETE FROM turso_support_tickets WHERE id = ?", args: [id] },
  ]);
  return Number(results[2]?.rowsAffected ?? 0) > 0;
}

/** "Remove / Clear Chat": wipes the thread, keeps the ticket, leaves a marker message. */
export async function clearTicketMessages(input: { ticketId: string; userId: string; userName: string | null; userRole: string | null }): Promise<boolean> {
  const ticket = await getTicketRecord(input.ticketId);
  if (!ticket) return false;
  const now = isoNow();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = await nextId("turso_support_messages");
    try {
      await tursoBatch([
        { sql: "DELETE FROM turso_support_messages WHERE ticket_id = ?", args: [input.ticketId] },
        {
          sql: `INSERT INTO turso_support_messages (${MESSAGE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          args: [id, input.ticketId, input.userId, input.userName, input.userRole, "Chat history was cleared.", null, now],
        },
        { sql: "UPDATE turso_support_tickets SET updated_at = ? WHERE id = ?", args: [now, input.ticketId] },
        { sql: "INSERT OR REPLACE INTO turso_support_reads (ticket_id, user_id, last_read_at) VALUES (?, ?, ?)", args: [input.ticketId, input.userId, now] },
      ]);
      return true;
    } catch (e) {
      if (attempt === 4 || !isConflict(e)) throw e;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Migration helpers (Supabase -> Turso)                               */
/* ------------------------------------------------------------------ */

const ticketInsert = (t: TicketRecord) => ({
  sql: `INSERT OR IGNORE INTO turso_support_tickets (${TICKET_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  args: [t.id, t.ticketNumber, t.userId, t.userName, t.userRole, t.subject, t.category, t.priority, t.status, t.attachmentUrl, t.createdAt, t.updatedAt] as InValue[],
});

const messageInsert = (m: MessageRecord) => ({
  sql: `INSERT OR IGNORE INTO turso_support_messages (${MESSAGE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  args: [m.id, m.ticketId, m.senderId, m.senderName, m.senderRole, m.message, m.attachmentUrl, m.createdAt] as InValue[],
});

async function runBatches<T>(rows: T[], toStmt: (row: T) => { sql: string; args: InValue[] }): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const results = await tursoBatch(rows.slice(i, i + 100).map(toStmt));
    for (const rs of results) inserted += Number(rs.rowsAffected ?? 0);
  }
  return inserted;
}

export const insertTicketsBatch = (rows: TicketRecord[]) => runBatches(rows, ticketInsert);
export const insertMessagesBatch = (rows: MessageRecord[]) => runBatches(rows, messageInsert);
