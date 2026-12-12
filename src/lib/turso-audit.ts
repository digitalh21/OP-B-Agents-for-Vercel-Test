/**
 * Audit Trail storage on Turso — `turso_audit_logs`.
 *
 * One table holds all three historical audit streams so the Audit Trail page
 * keeps its System / Admin / Profile tabs:
 *
 *   id            "<source>:<uuid|pg-id>"   source = audit_logs | admin_audit_logs | profile_activity_logs
 *   actor_*       who performed the action
 *   action        canonical action code
 *   entity_type   lead | <target_type> | profile_activity_logs | audit_logs
 *   entity_id     lead id / target id / profile user id
 *   details       JSON envelope with the source-specific fields (see AuditDetails)
 *   ip_address    client IP (admin trail)
 *   created_at    ISO-8601 UTC text — sorts lexicographically
 *
 * `details` is JSON because the column set above is fixed: it carries
 * `meta`, profile `section/field/old/new/note/hidden`, and the admin
 * `targetType/targetId/userAgent` without widening the table.
 *
 * Edge-safe: imports only `@/lib/turso` (fetch-based libSQL client).
 */
import { isoNow, isoOrNull, num, str, tursoBatch, tursoQuery, tursoRun, type InValue, type Row } from "@/lib/turso";

export const AUDIT_SOURCES = ["audit_logs", "admin_audit_logs", "profile_activity_logs"] as const;
export type AuditSource = (typeof AUDIT_SOURCES)[number];
export const SYSTEM_SOURCE: AuditSource = "audit_logs";
export const ADMIN_SOURCE: AuditSource = "admin_audit_logs";
export const PROFILE_SOURCE: AuditSource = "profile_activity_logs";

export type SystemDetails = { kind: "system"; detail: string | null; meta: unknown; leadId: number | null };
export type AdminDetails = {
  kind: "admin";
  detail: string | null;
  meta: unknown;
  targetType: string | null;
  targetId: string | null;
  userAgent: string | null;
};
export type ProfileDetails = {
  kind: "profile";
  userId: string;
  section: string | null;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  note: string | null;
  hidden: boolean;
  editedByAdmin: boolean;
};
export type AuditDetails = SystemDetails | AdminDetails | ProfileDetails;

export type AuditRecord = {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: AuditDetails | null;
  ipAddress: string | null;
  createdAt: string;
};

/* ------------------------------------------------------------------ */
/* Encoding / decoding                                                 */
/* ------------------------------------------------------------------ */

export const encodeDetails = (d: AuditDetails): string => JSON.stringify(d);

/** Tolerant decode: plain text written by an older build still reads as a system entry. */
export function decodeDetails(raw: unknown): AuditDetails | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as AuditDetails;
    if (parsed && typeof parsed === "object" && "kind" in parsed) return parsed;
  } catch {
    /* plain text */
  }
  return { kind: "system", detail: raw, meta: null, leadId: null };
}

export function sourceOf(id: string): AuditSource | null {
  const prefix = id.slice(0, id.indexOf(":"));
  return (AUDIT_SOURCES as readonly string[]).includes(prefix) ? (prefix as AuditSource) : null;
}

export const newAuditId = (source: AuditSource): string => `${source}:${crypto.randomUUID()}`;

function record(row: Row): AuditRecord {
  return {
    id: str(row, "id") ?? "",
    actorId: str(row, "actor_id"),
    actorName: str(row, "actor_name"),
    actorRole: str(row, "actor_role"),
    action: str(row, "action") ?? "",
    entityType: str(row, "entity_type"),
    entityId: str(row, "entity_id"),
    details: decodeDetails(str(row, "details")),
    ipAddress: str(row, "ip_address"),
    createdAt: str(row, "created_at") ?? "",
  };
}

const COLUMNS = "id, actor_id, actor_name, actor_role, action, entity_type, entity_id, details, ip_address, created_at";

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

export type AuditInsert = {
  id: string;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  details: AuditDetails;
  ipAddress?: string | null;
  createdAt?: string | null;
};

const insertStmt = (r: AuditInsert) => ({
  sql: `INSERT OR IGNORE INTO turso_audit_logs (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  args: [
    r.id,
    r.actorId ?? null,
    r.actorName ?? null,
    r.actorRole ?? null,
    r.action,
    r.entityType ?? null,
    r.entityId ?? null,
    encodeDetails(r.details),
    r.ipAddress ?? null,
    r.createdAt ?? isoNow(),
  ] as InValue[],
});

/** Single append (used by every live writer). */
export async function insertAudit(row: AuditInsert): Promise<void> {
  await tursoRun(insertStmt(row));
}

/** Bulk append for the migration tool — INSERT OR IGNORE, so re-runs never duplicate. */
export async function insertAuditBatch(rows: AuditInsert[]): Promise<number> {
  if (rows.length === 0) return 0;
  let inserted = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const results = await tursoBatch(rows.slice(i, i + 100).map(insertStmt));
    for (const rs of results) inserted += Number(rs.rowsAffected ?? 0);
  }
  return inserted;
}

/** Convenience writer for the system stream (logins, lead changes, tickets…). */
export function systemAudit(input: {
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  detail?: string | null;
  meta?: unknown;
  leadId?: number | null;
  createdAt?: string | null;
}): AuditInsert {
  const leadId = input.leadId ?? null;
  return {
    id: newAuditId(SYSTEM_SOURCE),
    actorId: input.actorId ?? null,
    actorName: input.actorName ?? null,
    actorRole: input.actorRole ?? null,
    action: input.action,
    entityType: leadId !== null ? "lead" : SYSTEM_SOURCE,
    entityId: leadId !== null ? String(leadId) : null,
    details: { kind: "system", detail: input.detail ?? null, meta: input.meta ?? null, leadId },
    ipAddress: null,
    createdAt: input.createdAt ?? isoNow(),
  };
}

/** Convenience writer for the immutable admin stream. */
export function adminAudit(input: {
  adminId: string;
  adminName?: string | null;
  adminRole?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  detail?: string | null;
  meta?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt?: string | null;
}): AuditInsert {
  return {
    id: newAuditId(ADMIN_SOURCE),
    actorId: input.adminId,
    actorName: input.adminName ?? null,
    actorRole: input.adminRole ?? null,
    action: input.action,
    entityType: input.targetType ?? ADMIN_SOURCE,
    entityId: input.targetId ?? null,
    details: {
      kind: "admin",
      detail: input.detail ?? null,
      meta: input.meta ?? null,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      userAgent: input.userAgent ?? null,
    },
    ipAddress: input.ipAddress ?? null,
    createdAt: input.createdAt ?? isoNow(),
  };
}

/** Convenience writer for the user-visible profile stream. */
export function profileAudit(input: {
  userId: string;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  section?: string | null;
  field?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
  note?: string | null;
  hidden?: boolean;
  editedByAdmin?: boolean;
  createdAt?: string | null;
}): AuditInsert {
  return {
    id: newAuditId(PROFILE_SOURCE),
    actorId: input.actorId ?? null,
    actorName: input.actorName ?? null,
    actorRole: input.actorRole ?? null,
    action: input.action,
    entityType: PROFILE_SOURCE,
    entityId: input.userId,
    details: {
      kind: "profile",
      userId: input.userId,
      section: input.section ?? null,
      field: input.field ?? null,
      oldValue: input.oldValue ?? null,
      newValue: input.newValue ?? null,
      note: input.note ?? null,
      hidden: input.hidden ?? false,
      editedByAdmin: input.editedByAdmin ?? false,
    },
    ipAddress: null,
    createdAt: input.createdAt ?? isoNow(),
  };
}

/* ------------------------------------------------------------------ */
/* Query building                                                      */
/* ------------------------------------------------------------------ */

class Where {
  parts: string[] = [];
  args: InValue[] = [];
  add(sql: string, ...args: InValue[]) {
    this.parts.push(sql);
    this.args.push(...args);
    return this;
  }
  get sql() {
    return this.parts.length ? `WHERE ${this.parts.join(" AND ")}` : "";
  }
}

const likeArg = (value: string) => `%${value.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

function sourceCond(w: Where, sources: AuditSource[]) {
  if (sources.length === 1) w.add("id LIKE ? ESCAPE '\\'", `${sources[0]}:%`);
  else if (sources.length > 1) w.add(`(${sources.map(() => "id LIKE ? ESCAPE '\\'").join(" OR ")})`, ...sources.map((s) => `${s}:%`));
}

export type AuditFilters = {
  sources?: AuditSource[];
  actorId?: string | null;
  actorIds?: string[];
  /** single action (filter dropdown) */
  action?: string | null;
  /** several actions (Clear Audit History chips) */
  actions?: string[];
  from?: string | null;
  to?: string | null;
  leadId?: number | null;
  q?: string | null;
  ids?: string[];
};

function applyFilters(w: Where, f: AuditFilters) {
  if (f.sources?.length) sourceCond(w, f.sources);
  if (f.ids?.length) {
    w.add(`id IN (${f.ids.map(() => "?").join(", ")})`, ...f.ids);
  }
  if (f.actorId) w.add("actor_id = ?", f.actorId);
  if (f.actorIds?.length) w.add(`actor_id IN (${f.actorIds.map(() => "?").join(", ")})`, ...f.actorIds);
  if (f.action && f.action !== "ALL") w.add("action = ?", f.action);
  if (f.actions?.length) w.add(`action IN (${f.actions.map(() => "?").join(", ")})`, ...f.actions);
  if (f.from) w.add("created_at >= ?", f.from);
  if (f.to) w.add("created_at <= ?", f.to);
  if (f.leadId) w.add("entity_type = 'lead' AND entity_id = ?", String(f.leadId));
  if (f.q) {
    const a = likeArg(f.q);
    w.add("(action LIKE ? ESCAPE '\\' OR details LIKE ? ESCAPE '\\' OR actor_name LIKE ? ESCAPE '\\' OR ip_address LIKE ? ESCAPE '\\')", a, a, a, a);
  }
}

const cutoff24h = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

/* ------------------------------------------------------------------ */
/* Row shapes consumed by the UI                                       */
/* ------------------------------------------------------------------ */

export type SystemRow = {
  id: string;
  action: string;
  detail: string | null;
  meta: unknown;
  createdAt: string;
  leadId: number | null;
  businessName: string | null;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
};

export type AdminRow = {
  id: string;
  source: "admin" | "profile";
  rowKey: string;
  action: string;
  detail: string | null;
  metaLine: string | null;
  createdAt: string;
  leadId: null;
  businessName: null;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
};

const joinParts = (...parts: Array<string | null | undefined>) => {
  const out = parts.map((p) => (p ?? "").trim()).filter(Boolean);
  return out.length ? out.join(" · ") : null;
};

export function toSystemRow(r: AuditRecord): SystemRow {
  const d = r.details?.kind === "system" ? r.details : null;
  return {
    id: r.id,
    action: r.action,
    detail: d?.detail ?? null,
    meta: d?.meta ?? null,
    createdAt: r.createdAt,
    leadId: d?.leadId ?? null,
    businessName: null,
    actorId: r.actorId,
    actorName: r.actorName,
    actorRole: r.actorRole,
  };
}

export function toAdminRow(r: AuditRecord): AdminRow {
  const source = sourceOf(r.id) === PROFILE_SOURCE ? "profile" : "admin";
  let detail: string | null = null;
  let metaLine: string | null = null;
  if (r.details?.kind === "profile") {
    const d = r.details;
    detail = joinParts(d.note) ?? joinParts(d.section, d.field, d.newValue ? `→ ${d.newValue}` : null);
    metaLine = joinParts(d.section, d.field, d.note);
  } else if (r.details?.kind === "admin") {
    const d = r.details;
    detail = d.detail;
    metaLine = joinParts(d.targetType, d.targetId, r.ipAddress);
  } else {
    detail = r.details?.kind === "system" ? r.details.detail : null;
    metaLine = r.ipAddress;
  }
  return {
    id: r.id,
    source,
    rowKey: r.id,
    action: r.action,
    detail,
    metaLine,
    createdAt: r.createdAt,
    leadId: null,
    businessName: null,
    actorId: r.actorId,
    actorName: r.actorName,
    actorRole: r.actorRole,
  };
}

export type ProfileActivityRow = {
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
  createdAt: string;
};

export function toProfileActivityRow(r: AuditRecord): ProfileActivityRow {
  const d = r.details?.kind === "profile" ? r.details : null;
  return {
    id: r.id,
    action: r.action,
    section: d?.section ?? null,
    field: d?.field ?? null,
    oldValue: d?.oldValue ?? null,
    newValue: d?.newValue ?? null,
    note: d?.note ?? null,
    actorName: r.actorName,
    actorRole: r.actorRole,
    hidden: d?.hidden ?? false,
    editedByAdmin: d?.editedByAdmin ?? false,
    createdAt: r.createdAt,
  };
}

export type AdminTrailRow = {
  id: string;
  adminId: string | null;
  adminName: string | null;
  adminRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: string | null;
  meta: unknown;
  ipAddress: string | null;
  createdAt: string;
};

export function toAdminTrailRow(r: AuditRecord): AdminTrailRow {
  const d = r.details?.kind === "admin" ? r.details : null;
  return {
    id: r.id,
    adminId: r.actorId,
    adminName: r.actorName,
    adminRole: r.actorRole,
    action: r.action,
    targetType: d?.targetType ?? null,
    targetId: d?.targetId ?? null,
    detail: d?.detail ?? null,
    meta: d?.meta ?? null,
    ipAddress: r.ipAddress,
    createdAt: r.createdAt,
  };
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export type AuditListResult = {
  rows: SystemRow[] | AdminRow[];
  total: number;
  actions: Array<{ action: string; count: number }>;
  sourceCounts: { all: number; admin: number; profile: number };
  summary: { today: number; total: number; actionTypes: number };
  global: { today: number; total: number; actionTypes: number; adminTotal: number; profileTotal: number };
};

/**
 * One round-trip per facet, all against Turso.
 * `mode` mirrors the UI tabs: "system" = audit_logs, "admin" = admin + profile.
 */
export async function listAudit(input: {
  mode: "system" | "admin";
  page: number;
  pageSize: number;
  logSource?: "all" | "admin" | "profile";
  filters: Omit<AuditFilters, "sources">;
}): Promise<AuditListResult> {
  const tabSources: AuditSource[] = input.mode === "system" ? [SYSTEM_SOURCE] : [ADMIN_SOURCE, PROFILE_SOURCE];
  const base = new Where();
  applyFilters(base, { ...input.filters, sources: tabSources });

  const scoped = new Where();
  applyFilters(scoped, { ...input.filters, sources: tabSources });
  const ls = input.logSource ?? "all";
  if (input.mode === "admin" && ls !== "all") sourceCond(scoped, [ls === "profile" ? PROFILE_SOURCE : ADMIN_SOURCE]);

  const cutoff = cutoff24h();
  const offset = Math.max(0, (input.page - 1) * input.pageSize);

  const [rowsRs, totalRs, actionsRs, summaryRs, splitRs, globalRs] = await Promise.all([
    tursoQuery({
      sql: `SELECT ${COLUMNS} FROM turso_audit_logs ${scoped.sql} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      args: [...scoped.args, input.pageSize, offset],
    }),
    tursoQuery({ sql: `SELECT COUNT(*) AS n FROM turso_audit_logs ${scoped.sql}`, args: scoped.args }),
    tursoQuery({
      sql: `SELECT action, COUNT(*) AS n FROM turso_audit_logs ${scoped.sql} GROUP BY action ORDER BY n DESC LIMIT 50`,
      args: scoped.args,
    }),
    tursoQuery({
      sql: `SELECT COUNT(*) AS total, SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS today, COUNT(DISTINCT action) AS action_types FROM turso_audit_logs ${scoped.sql}`,
      args: [cutoff, ...scoped.args],
    }),
    tursoQuery({
      sql: `SELECT SUM(CASE WHEN id LIKE 'admin_audit_logs:%' THEN 1 ELSE 0 END) AS admin, SUM(CASE WHEN id LIKE 'profile_activity_logs:%' THEN 1 ELSE 0 END) AS profile FROM turso_audit_logs ${base.sql}`,
      args: base.args,
    }),
    tursoQuery({
      sql: `SELECT COUNT(*) AS total,
                   SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS today,
                   COUNT(DISTINCT action) AS action_types,
                   SUM(CASE WHEN id LIKE 'admin_audit_logs:%' THEN 1 ELSE 0 END) AS admin_total,
                   SUM(CASE WHEN id LIKE 'profile_activity_logs:%' THEN 1 ELSE 0 END) AS profile_total
            FROM turso_audit_logs`,
      args: [cutoff],
    }),
  ]);

  const records = rowsRs.rows.map(record);
  const summaryRow = summaryRs.rows[0];
  const splitRow = splitRs.rows[0];
  const globalRow = globalRs.rows[0];
  const total = num(totalRs.rows[0] ?? ({} as Row), "n");

  return {
    rows: input.mode === "system" ? records.map(toSystemRow) : records.map(toAdminRow),
    total,
    actions: actionsRs.rows.map((r) => ({ action: str(r, "action") ?? "", count: num(r, "n") })),
    sourceCounts: {
      admin: num(splitRow ?? ({} as Row), "admin"),
      profile: num(splitRow ?? ({} as Row), "profile"),
      all: num(splitRow ?? ({} as Row), "admin") + num(splitRow ?? ({} as Row), "profile"),
    },
    summary: {
      total: num(summaryRow ?? ({} as Row), "total"),
      today: num(summaryRow ?? ({} as Row), "today"),
      actionTypes: num(summaryRow ?? ({} as Row), "action_types"),
    },
    global: {
      total: num(globalRow ?? ({} as Row), "total"),
      today: num(globalRow ?? ({} as Row), "today"),
      actionTypes: num(globalRow ?? ({} as Row), "action_types"),
      adminTotal: num(globalRow ?? ({} as Row), "admin_total"),
      profileTotal: num(globalRow ?? ({} as Row), "profile_total"),
    },
  };
}

/** Row counts per source — used by the migration card and the purge guard. */
export async function auditCounts(): Promise<Record<AuditSource, number> & { total: number }> {
  const rs = await tursoQuery(
    `SELECT SUM(CASE WHEN id LIKE 'audit_logs:%' THEN 1 ELSE 0 END) AS audit_logs,
            SUM(CASE WHEN id LIKE 'admin_audit_logs:%' THEN 1 ELSE 0 END) AS admin_audit_logs,
            SUM(CASE WHEN id LIKE 'profile_activity_logs:%' THEN 1 ELSE 0 END) AS profile_activity_logs,
            COUNT(*) AS total
     FROM turso_audit_logs`,
  );
  const r = rs.rows[0] ?? ({} as Row);
  return {
    audit_logs: num(r, "audit_logs"),
    admin_audit_logs: num(r, "admin_audit_logs"),
    profile_activity_logs: num(r, "profile_activity_logs"),
    total: num(r, "total"),
  };
}

/** Ids that already exist in Turso (purge safety check). */
export async function existingAuditIds(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const rs = await tursoQuery({
      sql: `SELECT id FROM turso_audit_logs WHERE id IN (${chunk.map(() => "?").join(", ")})`,
      args: chunk,
    });
    for (const r of rs.rows) out.add(str(r, "id") ?? "");
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Deletes (Audit Trail "Clear Audit History")                         */
/* ------------------------------------------------------------------ */

export type AuditDeleteResult = { counts: Record<AuditSource, number>; total: number };

function perSource(f: AuditFilters): Array<{ source: AuditSource; w: Where }> {
  const sources = f.sources?.length ? f.sources : [...AUDIT_SOURCES];
  return sources.map((source) => {
    const w = new Where();
    applyFilters(w, { ...f, sources: [source] });
    return { source, w };
  });
}

export async function countAuditForDelete(f: AuditFilters): Promise<AuditDeleteResult> {
  const counts = { audit_logs: 0, admin_audit_logs: 0, profile_activity_logs: 0 } as Record<AuditSource, number>;
  for (const { source, w } of perSource(f)) {
    const rs = await tursoQuery({ sql: `SELECT COUNT(*) AS n FROM turso_audit_logs ${w.sql}`, args: w.args });
    counts[source] = num(rs.rows[0] ?? ({} as Row), "n");
  }
  return { counts, total: counts.audit_logs + counts.admin_audit_logs + counts.profile_activity_logs };
}

export async function deleteAudit(f: AuditFilters): Promise<AuditDeleteResult> {
  const counts = { audit_logs: 0, admin_audit_logs: 0, profile_activity_logs: 0 } as Record<AuditSource, number>;
  for (const { source, w } of perSource(f)) {
    const rs = await tursoRun({ sql: `DELETE FROM turso_audit_logs ${w.sql}`, args: w.args });
    counts[source] = Number(rs.rowsAffected ?? 0);
  }
  return { counts, total: counts.audit_logs + counts.admin_audit_logs + counts.profile_activity_logs };
}

/* ------------------------------------------------------------------ */
/* Profile activity log (user-visible) + immutable admin listing       */
/* ------------------------------------------------------------------ */

export async function listProfileActivity(userId: string, includeHidden: boolean, limit = 200): Promise<ProfileActivityRow[]> {
  const w = new Where();
  w.add("id LIKE ? ESCAPE '\\'", `${PROFILE_SOURCE}:%`);
  w.add("entity_id = ?", userId);
  if (!includeHidden) w.add("details NOT LIKE '%\"hidden\":true%'");
  const rs = await tursoQuery({
    sql: `SELECT ${COLUMNS} FROM turso_audit_logs ${w.sql} ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [...w.args, limit],
  });
  return rs.rows.map((r) => toProfileActivityRow(record(r)));
}

export async function getProfileActivityByIds(ids: string[]): Promise<AuditRecord[]> {
  if (ids.length === 0) return [];
  const rs = await tursoQuery({
    sql: `SELECT ${COLUMNS} FROM turso_audit_logs WHERE id IN (${ids.map(() => "?").join(", ")})`,
    args: ids,
  });
  return rs.rows.map(record);
}

export async function patchProfileActivity(id: string, patch: { note?: string; hidden?: boolean }): Promise<boolean> {
  const [existing] = await getProfileActivityByIds([id]);
  if (!existing || existing.details?.kind !== "profile") return false;
  const d = existing.details;
  const next: ProfileDetails = {
    ...d,
    note: patch.note !== undefined ? patch.note : d.note,
    hidden: patch.hidden !== undefined ? patch.hidden : d.hidden,
    editedByAdmin: true,
  };
  const rs = await tursoRun({
    sql: `UPDATE turso_audit_logs SET details = ? WHERE id = ?`,
    args: [encodeDetails(next), id],
  });
  return Number(rs.rowsAffected ?? 0) > 0;
}

export async function deleteProfileActivity(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rs = await tursoRun({
    sql: `DELETE FROM turso_audit_logs WHERE id IN (${ids.map(() => "?").join(", ")}) AND id LIKE ? ESCAPE '\\'`,
    args: [...ids, `${PROFILE_SOURCE}:%`],
  });
  return Number(rs.rowsAffected ?? 0);
}

export async function listAdminTrail(limit: number, targetId?: string | null): Promise<AdminTrailRow[]> {
  const w = new Where();
  w.add("id LIKE ? ESCAPE '\\'", `${ADMIN_SOURCE}:%`);
  if (targetId) w.add("(entity_id = ? OR actor_id = ?)", targetId, targetId);
  const rs = await tursoQuery({
    sql: `SELECT ${COLUMNS} FROM turso_audit_logs ${w.sql} ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [...w.args, limit],
  });
  return rs.rows.map((r) => toAdminTrailRow(record(r)));
}

/* ------------------------------------------------------------------ */
/* CSV export                                                          */
/* ------------------------------------------------------------------ */

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? "" : typeof v === "string" ? v : JSON.stringify(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV for the current filter set (capped so an export can never be a DoS). */
export async function exportAuditCsv(input: {
  mode: "system" | "admin";
  filters: Omit<AuditFilters, "sources">;
  limit?: number;
}): Promise<string> {
  const w = new Where();
  applyFilters(w, { ...input.filters, sources: input.mode === "system" ? [SYSTEM_SOURCE] : [ADMIN_SOURCE, PROFILE_SOURCE] });
  const rs = await tursoQuery({
    sql: `SELECT ${COLUMNS} FROM turso_audit_logs ${w.sql} ORDER BY created_at DESC, id DESC LIMIT ?`,
    args: [...w.args, Math.min(input.limit ?? 5000, 20000)],
  });
  const records = rs.rows.map(record);
  const header = ["id", "created_at", "source", "action", "actor_name", "actor_role", "actor_id", "detail", "context", "ip_address"];
  const lines = [header.join(",")];
  for (const r of records) {
    const shaped = input.mode === "system" ? toSystemRow(r) : toAdminRow(r);
    lines.push(
      [
        r.id,
        r.createdAt,
        input.mode === "system" ? SYSTEM_SOURCE : (shaped as AdminRow).source,
        r.action,
        r.actorName,
        r.actorRole,
        r.actorId,
        shaped.detail,
        input.mode === "system" ? (shaped as SystemRow).leadId : (shaped as AdminRow).metaLine,
        r.ipAddress,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\n");
}

export { isoOrNull };
