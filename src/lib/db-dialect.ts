import { sql } from "drizzle-orm";
import { db, dbStatus } from "@/db";

/**
 * db-dialect.ts — one fault-tolerant, dialect-aware surface for schema and stats reads.
 *
 * Why this exists: the Admin Control Panel asked Supabase-specific questions of whatever
 * driver happened to be connected — `information_schema.columns`, `information_schema.tables`,
 * `current_schema()`, `pg_class`, `pg_database_size(current_database())`, and
 * `select count(*)::int` chains over six ledgers. Those are valid only on Postgres, only when
 * the role is granted them, and not at all on:
 *   • Turso / libSQL (SQLite: no information_schema, no pg_* functions),
 *   • a Supabase TRANSACTION POOLER role that denies pg_database_size,
 *   • a preview/Edge deployment where DATABASE_URL is absent entirely.
 * Each failure surfaced as `Failed query: …`, which in the worst case (bootstrap's very first
 * statement, run by ~20 routes and the app layout) took the whole dashboard down.
 *
 * Every helper here therefore:
 *   1. checks the ACTIVE dialect first and answers from the right catalogue
 *      (information_schema/pg_catalog on Postgres, sqlite_master on SQLite);
 *   2. returns a typed SAFE DEFAULT (`false` / `0` / `null` / `[]`) on any error,
 *      missing object, missing privilege, or unsupported function;
 *   3. never throws, so callers cannot turn a schema question into a 500;
 *   4. reports what happened through `lastIssue()` so the Admin sees per-table badges
 *      instead of a global error modal.
 */

export type Dialect = "postgres" | "sqlite" | "unknown";

let dialectCache: Dialect | null = null;

/**
 * Detect the live dialect once per process, cheaply and safely. A pool that cannot be
 * reached at all is reported as `unknown` rather than throwing.
 */
export async function activeDialect(): Promise<Dialect> {
  if (dialectCache) return dialectCache;
  if (!dbStatus().ok) return (dialectCache = "unknown");
  try {
    // Postgres answers this; SQLite errors immediately.
    const r = await db.execute<{ v: string }>(sql`select version() as v`);
    const v = String(r.rows[0]?.v ?? "");
    dialectCache = /postgres|postgrest/i.test(v) ? "postgres" : "unknown";
  } catch {
    try {
      const r = await db.execute<{ v: string }>(sql`select sqlite_version() as v`);
      dialectCache = r.rows.length > 0 ? "sqlite" : "unknown";
    } catch {
      dialectCache = "unknown";
    }
  }
  return dialectCache;
}

/** Test-only seam: force re-detection after changing the environment. */
export function resetDialectCache(): void {
  dialectCache = null;
}

const issues: string[] = [];
const MAX_ISSUES = 25;

function note(table: string, detail: string): void {
  if (issues.length >= MAX_ISSUES) return;
  issues.push(`${table}: ${detail}`.slice(0, 240));
}

export function lastIssues(): string[] {
  return [...issues];
}

export function clearIssues(): void {
  issues.length = 0;
}

const ident = (name: string) => '"' + name.replace(/[^a-z0-9_]/gi, "") + '"';
const text = (value: string) => "'" + value.replace(/'/g, "''") + "'";

/** Runs `run` and converts ANY failure into `fallback`, recording why. */
export async function safeQuery<T>(label: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    const value = await run();
    return value === undefined || value === null ? fallback : value;
  } catch (e) {
    note(label, e instanceof Error ? e.message : String(e));
    return fallback;
  }
}

/**
 * Does a table exist in the connected database? Postgres uses information_schema,
 * SQLite uses sqlite_master, and an unreachable/unknown host answers false.
 */
export async function tableExists(table: string): Promise<boolean> {
  const clean = table.replace(/[^a-z0-9_]/gi, "");
  if (!clean) return false;
  const dialect = await activeDialect();
  if (dialect === "sqlite") {
    return safeQuery(
      clean,
      async () => {
        const r = await db.execute<{ n: number }>(
          sql.raw(`select count(*) as n from sqlite_master where type='table' and name=${text(clean)}`),
        );
        return Number(r.rows[0]?.n ?? 0) > 0;
      },
      false,
    );
  }
  if (dialect === "postgres") {
    return safeQuery(
      clean,
      async () => {
        const r = await db.execute<{ x: number }>(
          sql.raw(
            `select 1 as x from information_schema.tables where table_schema = current_schema() and table_name = ${text(clean)} limit 1`,
          ),
        );
        return r.rows.length > 0;
      },
      false,
    );
  }
  return false;
}

/** Column list of a table, dialect-aware; [] when unknown, missing or denied. */
export async function tableColumns(table: string): Promise<string[]> {
  const clean = table.replace(/[^a-z0-9_]/gi, "");
  if (!clean) return [];
  const dialect = await activeDialect();
  if (dialect === "sqlite") {
    return safeQuery(clean, async () => {
      const r = await db.execute<{ name: string }>(sql.raw(`select name from pragma_table_info(${text(clean)})`));
      return r.rows.map((x) => x.name).filter(Boolean);
    }, []);
  }
  if (dialect === "postgres") {
    return safeQuery(clean, async () => {
      const r = await db.execute<{ column_name: string }>(
        sql.raw(
          `select column_name from information_schema.columns where table_schema = current_schema() and table_name = ${text(clean)}`,
        ),
      );
      return r.rows.map((x) => x.column_name).filter(Boolean);
    }, []);
  }
  return [];
}

export type ColumnMeta = { name: string; type: string; required: boolean; hasDefault: boolean };

/** Full column metadata for the mirror layer; [] on any failure. */
export async function columnMeta(table: string): Promise<ColumnMeta[]> {
  const clean = table.replace(/[^a-z0-9_]/gi, "");
  if (!clean) return [];
  const dialect = await activeDialect();
  if (dialect !== "postgres") {
    // SQLite: name + type + notnull + dflt_value; no per-column nullability surprises.
    return safeQuery(clean, async () => {
      const r = await db.execute<{ name: string; type: string; notnull: number; dflt_value: unknown }>(
        sql.raw(`select name, type, notnull, dflt_value from pragma_table_info(${text(clean)})`),
      );
      return r.rows.map((x) => ({
        name: String(x.name),
        type: String(x.type ?? ""),
        required: Number(x.notnull ?? 0) === 1,
        hasDefault: x.dflt_value !== null && x.dflt_value !== undefined,
      }));
    }, []);
  }
  return safeQuery(clean, async () => {
    const r = await db.execute<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      sql.raw(
        "select column_name, data_type, is_nullable, column_default from information_schema.columns " +
          `where table_schema = current_schema() and table_name = ${text(clean)}`,
      ),
    );
    return r.rows.map((x) => ({
      name: x.column_name,
      type: x.data_type ?? "",
      required: x.is_nullable === "NO",
      hasDefault: Boolean(x.column_default),
    }));
  }, []);
}

/** Row count of a table — 0 when it is absent, denied, or the host is unreachable. */
export async function countRows(table: string): Promise<number> {
  const clean = table.replace(/[^a-z0-9_]/gi, "");
  if (!clean) return 0;
  return safeQuery(clean, async () => {
    const r = await db.execute<{ n: number | bigint | string }>(sql.raw(`select count(*) as n from ${ident(clean)}`));
    const raw = r.rows[0]?.n;
    const n = typeof raw === "bigint" ? Number(raw) : Number(raw ?? 0);
    return Number.isFinite(n) ? n : 0;
  }, 0);
}

/** Count with a predicate; 0 on any failure (the predicate is code-supplied, never user input). */
export async function countWhere(table: string, where: string): Promise<number> {
  const clean = table.replace(/[^a-z0-9_]/gi, "");
  if (!clean || !where) return 0;
  return safeQuery(clean, async () => {
    const r = await db.execute<{ n: number | string }>(sql.raw(`select count(*) as n from ${ident(clean)} where ${where}`));
    const n = Number(r.rows[0]?.n ?? 0);
    return Number.isFinite(n) ? n : 0;
  }, 0);
}

/**
 * Database size in bytes. Postgres-only (pg_database_size), frequently denied to a pooler
 * role, and meaningless on SQLite — so `null` is the normal, non-error answer.
 */
export async function dbSizeBytes(): Promise<number | null> {
  const dialect = await activeDialect();
  if (dialect !== "postgres") return null;
  return safeQuery("pg_database_size", async () => {
    const r = await db.execute<{ n: bigint | number | null }>(sql`select pg_database_size(current_database())::bigint as n`);
    const v = r.rows[0]?.n;
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }, null);
}

/** Table names of the connected database; [] when unsupported or unreachable. */
export async function listTables(): Promise<string[]> {
  const dialect = await activeDialect();
  if (dialect === "sqlite") {
    return safeQuery("sqlite_master", async () => {
      const r = await db.execute<{ name: string }>(
        sql`select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name`,
      );
      return r.rows.map((x) => x.name);
    }, []);
  }
  if (dialect === "postgres") {
    return safeQuery("information_schema.tables", async () => {
      const r = await db.execute<{ table_name: string }>(
        sql`select table_name from information_schema.tables where table_schema = current_schema() order by table_name`,
      );
      return r.rows.map((x) => x.table_name);
    }, []);
  }
  return [];
}

/** Whether the connected role can run the Postgres introspection the panel likes. */
export async function probeCapabilities(): Promise<{
  dialect: Dialect;
  reachable: boolean;
  informationSchema: boolean;
  sizeFunction: boolean;
  reason: string | null;
}> {
  const status = dbStatus();
  if (!status.ok) {
    return { dialect: "unknown", reachable: false, informationSchema: false, sizeFunction: false, reason: status.reason };
  }
  const dialect = await activeDialect();
  const tables = await listTables();
  const size = await dbSizeBytes();
  return {
    dialect,
    reachable: tables.length > 0,
    informationSchema: dialect === "postgres" ? tables.length > 0 : false,
    sizeFunction: size !== null,
    reason: tables.length === 0 ? (lastIssues().pop() ?? "no tables readable") : null,
  };
}

/**
 * Rows of a table whose timestamp column is newer than `hours` ago.
 * The interval literal differs per engine (Postgres `now() - interval`, SQLite
 * `datetime('now', …)`), so the syntax is chosen from the detected dialect and any
 * failure — absent table, absent column, denied role, unsupported function — is 0.
 */
export async function countRecent(table: string, column = "created_at", hours = 24): Promise<number> {
  const clean = table.replace(/[^a-z0-9_]/gi, "");
  const col = column.replace(/[^a-z0-9_]/gi, "");
  if (!clean || !col) return 0;
  const dialect = await activeDialect();
  const h = Math.max(1, Math.floor(hours));
  const predicate =
    dialect === "sqlite"
      ? `"${col}" > datetime('now', '-${h} hours')`
      : `"${col}" > now() - interval '${h} hours'`;
  return countWhere(clean, predicate);
}

/** Distinct values of a column (0 when unsupported). */
export async function countDistinct(table: string, column: string): Promise<number> {
  const clean = table.replace(/[^a-z0-9_]/gi, "");
  const col = column.replace(/[^a-z0-9_]/gi, "");
  if (!clean || !col) return 0;
  return safeQuery(clean, async () => {
    const r = await db.execute<{ n: number | string }>(sql.raw(`select count(distinct "${col}") as n from "${clean}"`));
    const n = Number(r.rows[0]?.n ?? 0);
    return Number.isFinite(n) ? n : 0;
  }, 0);
}
