/**
 * Multi-database driver layer for the Admin "Databases & Migrations" studio.
 *
 * Supports TWO engines behind one small interface:
 *   - `supabase_postgres` — any PostgreSQL / Supabase database (via `pg`)
 *   - `turso_libsql`      — Turso / libSQL (via `@libsql/client/web` ONLY, the
 *                           fetch-based client — never the native binding)
 *
 * Everything here is Node-runtime only (it is imported exclusively from Node
 * route handlers). Secrets never leave this module: `DbProfile` carries the raw
 * URL/token, while the API only ever serialises `maskProfile()`.
 */
import { Client } from "pg";
import { createClient } from "@libsql/client/web";
import { sanitizeDatabaseUrl } from "@/lib/db-url";

export type Engine = "supabase_postgres" | "turso_libsql";

export const ENGINES: Array<{ value: Engine; label: string }> = [
  { value: "supabase_postgres", label: "Supabase PostgreSQL" },
  { value: "turso_libsql", label: "Turso libSQL" },
];

export function isEngine(value: unknown): value is Engine {
  return value === "supabase_postgres" || value === "turso_libsql";
}

/** Full connection profile (with secrets) — server-side only. */
export type DbProfile = {
  id: number;
  nickname: string;
  engine: Engine;
  url: string;
  authToken: string;
  envKey: string | null;
  notes: string | null;
};

/** Safe, masked shape sent to the browser. */
export type MaskedProfile = {
  id: number;
  nickname: string;
  engine: Engine;
  engineLabel: string;
  /** "env" when the connection comes from an environment variable */
  source: "env" | "stored";
  envKey: string | null;
  /** host only — never the password or token */
  host: string | null;
  /** masked token (last 4 chars) or null */
  tokenMask: string | null;
  hasUrl: boolean;
  notes: string | null;
  updatedAt?: string | null;
};

export function maskProfile(p: DbProfile): MaskedProfile {
  let host: string | null = null;
  if (p.url) {
    try {
      if (p.engine === "turso_libsql") host = new URL(p.url.replace(/^libsql:/i, "https:")).host;
      else host = new URL(sanitizeDatabaseUrl(p.url)).host;
    } catch {
      host = p.url.replace(/:\/\/.*@/, "://••••@").slice(0, 60);
    }
  }
  return {
    id: p.id,
    nickname: p.nickname,
    engine: p.engine,
    engineLabel: ENGINES.find((e) => e.value === p.engine)?.label ?? p.engine,
    source: p.envKey ? "env" : "stored",
    envKey: p.envKey,
    host,
    tokenMask: p.authToken ? `••••${p.authToken.slice(-4)}` : null,
    hasUrl: Boolean(p.url),
    notes: p.notes,
  };
}

/* ------------------------------------------------------------------ */
/* Timeouts                                                            */
/* ------------------------------------------------------------------ */

export class DbTimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what} timed out after ${Math.round(ms / 1000)}s`);
    this.name = "DbTimeoutError";
  }
}

/** Races a promise against a hard deadline (rejects with DbTimeoutError). */
export async function withDeadline<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new DbTimeoutError(what, ms)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Read helpers (engine-agnostic)                                      */
/* ------------------------------------------------------------------ */

export type TableInfo = {
  name: string;
  rowCount: number | null;
  columnCount: number;
  sizeBytes: number | null;
};

export type ColumnInfo = { name: string; type: string; pk?: boolean };

const IDENT = /^[A-Za-z_][A-Za-z0-9_$]*$/;
/** Postgres identifiers come from information_schema (already trusted), but a
 *  Turso/SQLite table name can contain anything — always quote + escape. */
function quoteIdent(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

export function isSafeIdentifier(name: string): boolean {
  return IDENT.test(name);
}

type PgConn = { client: Client };
type TursoConn = { client: ReturnType<typeof createClient> };

async function pgConnect(p: DbProfile): Promise<PgConn> {
  const url = sanitizeDatabaseUrl(p.url);
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  const client = new Client({
    connectionString: url,
    ...(host.endsWith("supabase.com") || host.endsWith("supabase.co") ? { ssl: { rejectUnauthorized: false } } : {}),
    connectionTimeoutMillis: 6_000,
    statement_timeout: 20_000,
    query_timeout: 20_000,
    application_name: "ags-migration-studio",
  });
  await client.connect();
  return { client };
}

function tursoConnect(p: DbProfile): TursoConn {
  return { client: createClient({ url: p.url, authToken: p.authToken || undefined, intMode: "number" }) };
}

/** Runs `fn` with a live connection, always closing it. */
export async function withConnection<T>(
  p: DbProfile,
  fn: (conn: PgConn | TursoConn, engine: Engine) => Promise<T>,
  deadlineMs = 25_000,
): Promise<T> {
  if (p.engine === "turso_libsql") {
    const conn = tursoConnect(p);
    return withDeadline(fn(conn, p.engine), deadlineMs, `${p.nickname} (Turso)`);
  }
  const conn = await withDeadline(pgConnect(p), 8_000, `${p.nickname} (connect)`);
  try {
    return await withDeadline(fn(conn, p.engine), deadlineMs, `${p.nickname} (Postgres)`);
  } finally {
    await conn.client.end().catch(() => undefined);
  }
}

export type TestResult = { ok: boolean; latencyMs: number; version: string | null; error: string | null };

export async function testConnection(p: DbProfile): Promise<TestResult> {
  const started = Date.now();
  try {
    const version = await withConnection(
      p,
      async (conn, engine) => {
        if (engine === "turso_libsql") {
          const rs = await (conn as TursoConn).client.execute("select sqlite_version() as v");
          return `SQLite ${String(rs.rows[0]?.v ?? "")}`.trim();
        }
        const res = await (conn as PgConn).client.query<{ version: string }>("select version() as version");
        return String(res.rows[0]?.version ?? "").split(",")[0] ?? null;
      },
      8_000,
    );
    return { ok: true, latencyMs: Date.now() - started, version, error: null };
  } catch (e) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      version: null,
      error: e instanceof Error ? e.message.replace(/password=[^\s&]+/gi, "password=••••") : "Connection failed",
    };
  }
}

/** Every user table in the database, with row + column counts. */
export async function listTables(p: DbProfile): Promise<TableInfo[]> {
  return withConnection(p, async (conn, engine) => {
    if (engine === "turso_libsql") {
      const c = (conn as TursoConn).client;
      const rs = await c.execute(
        "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name not like '_litestream%' order by name",
      );
      const out: TableInfo[] = [];
      for (const row of rs.rows) {
        const name = String(row.name);
        const cols = await c.execute(`pragma table_info(${quoteIdent(name)})`);
        let count: number | null = null;
        try {
          const cr = await c.execute(`select count(*) as n from ${quoteIdent(name)}`);
          count = Number(cr.rows[0]?.n ?? 0);
        } catch {
          count = null;
        }
        out.push({ name, rowCount: count, columnCount: cols.rows.length, sizeBytes: null });
      }
      return out;
    }
    const client = (conn as PgConn).client;
    const res = await client.query<{ table_name: string; cols: string }>(
      `select c.relname as table_name,
              (select count(*) from information_schema.columns col
                where col.table_schema = 'public' and col.table_name = c.relname)::text as cols
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r','p')
        order by c.relname`,
    );
    const out: TableInfo[] = [];
    for (const row of res.rows) {
      const name = row.table_name;
      let count: number | null = null;
      let size: number | null = null;
      try {
        const cr = await client.query<{ n: string }>(`select count(*)::text as n from ${quoteIdent(name)}`);
        count = Number(cr.rows[0]?.n ?? 0);
      } catch {
        count = null;
      }
      try {
        const sr = await client.query<{ s: string }>(`select pg_total_relation_size($1::regclass)::text as s`, [quoteIdent(name)]);
        size = Number(sr.rows[0]?.s ?? 0) || null;
      } catch {
        size = null;
      }
      out.push({ name, rowCount: count, columnCount: Number(row.cols ?? 0), sizeBytes: size });
    }
    return out;
  }, 40_000);
}

/** Ordered column list (name + declared type) for one table. */
export async function tableColumns(p: DbProfile, table: string): Promise<ColumnInfo[]> {
  return withConnection(p, async (conn, engine) => {
    if (engine === "turso_libsql") {
      const rs = await (conn as TursoConn).client.execute(`pragma table_info(${quoteIdent(table)})`);
      return rs.rows.map((r) => ({
        name: String(r.name),
        type: String(r.type ?? "TEXT") || "TEXT",
        pk: Number(r.pk ?? 0) > 0,
      }));
    }
    const res = await (conn as PgConn).client.query<{ column_name: string; data_type: string; is_pk: boolean }>(
      `select c.column_name,
              c.data_type,
              exists (
                select 1
                  from pg_index i
                  join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                 where i.indrelid = format('%I.%I', c.table_schema, c.table_name)::regclass
                   and i.indisprimary
                   and a.attname = c.column_name
              ) as is_pk
         from information_schema.columns c
        where c.table_schema = 'public' and c.table_name = $1
        order by c.ordinal_position`,
      [table],
    );
    return res.rows.map((r) => ({ name: r.column_name, type: r.data_type, pk: Boolean(r.is_pk) }));
  }, 12_000);
}

export async function tableExists(p: DbProfile, table: string): Promise<boolean> {
  return withConnection(p, async (conn, engine) => {
    if (engine === "turso_libsql") {
      const rs = await (conn as TursoConn).client.execute({
        sql: "select 1 as x from sqlite_master where type = 'table' and name = ? limit 1",
        args: [table],
      });
      return rs.rows.length > 0;
    }
    const res = await (conn as PgConn).client.query<{ x: number }>(
      `select 1 as x from information_schema.tables where table_schema = 'public' and table_name = $1 limit 1`,
      [table],
    );
    return res.rows.length > 0;
  }, 12_000);
}

export type Row = Record<string, unknown>;

export async function countRows(p: DbProfile, table: string): Promise<number> {
  return withConnection(p, async (conn, engine) => {
    if (engine === "turso_libsql") {
      const rs = await (conn as TursoConn).client.execute(`select count(*) as n from ${quoteIdent(table)}`);
      return Number(rs.rows[0]?.n ?? 0);
    }
    const res = await (conn as PgConn).client.query<{ n: string }>(`select count(*)::text as n from ${quoteIdent(table)}`);
    return Number(res.rows[0]?.n ?? 0);
  }, 20_000);
}

export async function readChunk(p: DbProfile, table: string, offset: number, limit: number): Promise<Row[]> {
  return withConnection(p, async (conn, engine) => {
    if (engine === "turso_libsql") {
      const rs = await (conn as TursoConn).client.execute({
        sql: `select * from ${quoteIdent(table)} limit ? offset ?`,
        args: [limit, offset],
      });
      return rs.rows.map((r) => ({ ...r }));
    }
    const res = await (conn as PgConn).client.query(
      `select * from ${quoteIdent(table)} limit $1 offset $2`,
      [limit, offset],
    );
    return res.rows as Row[];
  }, 25_000);
}

/* ------------------------------------------------------------------ */
/* Writes                                                             */
/* ------------------------------------------------------------------ */

/** Maps a declared type from either engine onto a target-engine column type. */
function targetType(sourceType: string, target: Engine): string {
  const t = sourceType.toLowerCase();
  if (target === "supabase_postgres") {
    if (/int|serial|numeric|decimal|double|float|real/.test(t)) return "numeric";
    if (/bool/.test(t)) return "boolean";
    if (/json/.test(t)) return "jsonb";
    if (/timestamp|datetime|date/.test(t)) return "timestamptz";
    if (/blob|bytea/.test(t)) return "bytea";
    return "text";
  }
  // Turso / SQLite affinities
  if (/int|serial|bool|timestamp|datetime|date/.test(t)) return "INTEGER";
  if (/numeric|decimal|double|float|real/.test(t)) return "REAL";
  if (/blob|bytea/.test(t)) return "BLOB";
  return "TEXT";
}

/** Creates the table in the target when it is missing (never drops anything). */
export async function ensureTargetTable(
  target: DbProfile,
  table: string,
  sourceColumns: ColumnInfo[],
): Promise<boolean> {
  if (!isSafeIdentifier(table) || sourceColumns.length === 0) return false;
  const cols = sourceColumns.filter((c) => isSafeIdentifier(c.name));
  if (cols.length === 0) return false;
  // Carry the source PRIMARY KEY across: it is what makes re-running a
  // migration a no-op (ON CONFLICT DO NOTHING / INSERT OR IGNORE need a
  // unique constraint to detect the duplicate rows).
  const pkCols = cols.filter((c) => c.pk).map((c) => quoteIdent(c.name));
  const pkClause = pkCols.length > 0 ? `, PRIMARY KEY (${pkCols.join(", ")})` : "";
  const ddl = `CREATE TABLE IF NOT EXISTS ${quoteIdent(table)} (${cols
    .map((c) => `${quoteIdent(c.name)} ${targetType(c.type, target.engine)}`)
    .join(", ")}${pkClause})`;
  return withConnection(target, async (conn, engine) => {
    if (engine === "turso_libsql") await (conn as TursoConn).client.execute(ddl);
    else await (conn as PgConn).client.query(ddl);
    return true;
  }, 15_000);
}

/** Coerces a value from one engine to something the target engine accepts. */
function coerce(value: unknown, targetTypeName: string | undefined, target: Engine): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return target === "turso_libsql" ? value.toISOString() : value;
  if (typeof value === "boolean") return target === "turso_libsql" ? (value ? 1 : 0) : value;
  if (value instanceof Uint8Array) return target === "turso_libsql" ? value : Buffer.from(value);
  if (typeof value === "object") return JSON.stringify(value);
  if (target === "supabase_postgres" && targetTypeName) {
    const t = targetTypeName.toLowerCase();
    // SQLite stores booleans as 0/1 — Postgres wants a real boolean.
    if (t === "boolean" && (value === 0 || value === 1 || value === "0" || value === "1")) {
      return value === 1 || value === "1";
    }
  }
  return value;
}

export type InsertResult = { rowsRead: number; rowsCopied: number; skipped: number };

/**
 * Idempotent, non-destructive chunk insert:
 *   - Postgres target → ON CONFLICT DO NOTHING
 *   - Turso target    → INSERT OR IGNORE
 * Only columns present in BOTH source and target are copied.
 */
export async function insertChunk(
  target: DbProfile,
  table: string,
  columns: string[],
  targetColumnTypes: Map<string, string>,
  rows: Row[],
): Promise<InsertResult> {
  if (rows.length === 0 || columns.length === 0) return { rowsRead: rows.length, rowsCopied: 0, skipped: 0 };

  return withConnection(target, async (conn, engine) => {
    let copied = 0;
    if (engine === "turso_libsql") {
      const client = (conn as TursoConn).client;
      const stmt = `INSERT OR IGNORE INTO ${quoteIdent(table)} (${columns
        .map(quoteIdent)
        .join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
      type LibsqlArg = string | number | bigint | null | Uint8Array | ArrayBuffer;
      const batch = rows.map((row) => ({
        sql: stmt,
        args: columns.map((c) => coerce(row[c], targetColumnTypes.get(c), "turso_libsql") as LibsqlArg),
      }));
      for (let i = 0; i < batch.length; i += 100) {
        const results = await client.batch(batch.slice(i, i + 100), "write");
        for (const r of results) copied += Number(r.rowsAffected ?? 0);
      }
      return { rowsRead: rows.length, rowsCopied: copied, skipped: rows.length - copied };
    }

    const client = (conn as PgConn).client;
    const stmt = `INSERT INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(", ")}) VALUES (${columns
      .map((_, i) => `$${i + 1}`)
      .join(", ")}) ON CONFLICT DO NOTHING`;
    await client.query("BEGIN");
    try {
      for (const row of rows) {
        const res = await client.query(stmt, columns.map((c) => coerce(row[c], targetColumnTypes.get(c), "supabase_postgres")));
        copied += Number(res.rowCount ?? 0);
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw e;
    }
    return { rowsRead: rows.length, rowsCopied: copied, skipped: rows.length - copied };
  }, 28_000);
}

/** Common columns between source and target + those missing in the target. */
export function compareColumns(source: ColumnInfo[], target: ColumnInfo[]) {
  const targetNames = new Set(target.map((c) => c.name));
  const sourceNames = new Set(source.map((c) => c.name));
  return {
    common: source.filter((c) => targetNames.has(c.name)).map((c) => c.name),
    missingInTarget: source.filter((c) => !targetNames.has(c.name)).map((c) => c.name),
    extraInTarget: target.filter((c) => !sourceNames.has(c.name)).map((c) => c.name),
  };
}
