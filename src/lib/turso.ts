/**
 * Turso (libSQL) client — 100% Edge-compatible.
 *
 * Uses `@libsql/client/web`, the pure HTTP/Web client: no native Node bindings,
 * no `net`/`tls`/`fs`, nothing that breaks on Vercel Edge Runtime or Cloudflare
 * Pages. Every call is a `fetch` to the Hrana-over-HTTP endpoint.
 *
 * The same module is imported from Edge route handlers AND from Node route
 * handlers / server helpers, so audit + support data can be written from
 * anywhere in the app through one code path.
 *
 * Configuration (read at runtime, never at build time):
 *   TURSO_DATABASE_URL   libsql://<db>.turso.io  (or https://… / http://…)
 *   TURSO_AUTH_TOKEN     database auth token
 *
 * When either variable is missing `tursoConfigured()` is false and every caller
 * falls back to Supabase/Postgres — nothing here throws on a missing env.
 */
import { createClient, type Client, type InStatement, type ResultSet, type Row } from "@libsql/client/web";

export type { InStatement, ResultSet, Row };
export type InValue = string | number | bigint | null | Uint8Array | ArrayBuffer;

/* ------------------------------------------------------------------ */
/* Environment                                                         */
/* ------------------------------------------------------------------ */

function readEnv(): { url: string; token: string } {
  const clean = (v: string | undefined) => (v ?? "").trim().replace(/^["']|["']$/g, "");
  return { url: clean(process.env.TURSO_DATABASE_URL), token: clean(process.env.TURSO_AUTH_TOKEN) };
}

export type TursoEnvStatus = {
  configured: boolean;
  /** host:port of the database, never the token */
  host: string | null;
  hasUrl: boolean;
  hasToken: boolean;
};

export function tursoEnvStatus(): TursoEnvStatus {
  const { url, token } = readEnv();
  let host: string | null = null;
  try {
    const u = new URL(url.replace(/^libsql:/i, "https:"));
    host = u.host || null;
  } catch {
    host = null;
  }
  return { configured: Boolean(url && token), host, hasUrl: Boolean(url), hasToken: Boolean(token) };
}

/** True only when BOTH Turso variables are present. */
export function tursoConfigured(): boolean {
  return tursoEnvStatus().configured;
}

/* ------------------------------------------------------------------ */
/* Client (one per process, cached on globalThis)                      */
/* ------------------------------------------------------------------ */

type GlobalWithTurso = typeof globalThis & {
  __agsTursoClient?: Client;
  __agsTursoClientKey?: string;
  __agsTursoSchema?: Promise<void>;
};
const g = globalThis as GlobalWithTurso;

export function getTursoClient(): Client | null {
  const { url, token } = readEnv();
  if (!url || !token) return null;
  const key = `${url}|${token.slice(-8)}`;
  if (!g.__agsTursoClient || g.__agsTursoClientKey !== key) {
    g.__agsTursoClient = createClient({ url, authToken: token, intMode: "number" });
    g.__agsTursoClientKey = key;
    g.__agsTursoSchema = undefined;
  }
  return g.__agsTursoClient;
}

/* ------------------------------------------------------------------ */
/* Schema — idempotent, created on first access                        */
/* ------------------------------------------------------------------ */

/**
 * Table names are fixed by the migration spec. `turso_support_reads` is the one
 * addition: the Support desk shows "N new reply" badges, and read receipts need
 * somewhere to live now that the thread no longer sits in Postgres.
 */
export const TURSO_TABLES = ["turso_audit_logs", "turso_support_tickets", "turso_support_messages", "turso_support_reads"] as const;

export const TURSO_SCHEMA: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS turso_audit_logs (
     id TEXT PRIMARY KEY,
     actor_id TEXT,
     actor_name TEXT,
     actor_role TEXT,
     action TEXT,
     entity_type TEXT,
     entity_id TEXT,
     details TEXT,
     ip_address TEXT,
     created_at TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_turso_audit_created ON turso_audit_logs (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_turso_audit_actor ON turso_audit_logs (actor_id)`,
  `CREATE INDEX IF NOT EXISTS idx_turso_audit_action ON turso_audit_logs (action)`,
  `CREATE INDEX IF NOT EXISTS idx_turso_audit_entity ON turso_audit_logs (entity_type, entity_id)`,

  `CREATE TABLE IF NOT EXISTS turso_support_tickets (
     id TEXT PRIMARY KEY,
     ticket_number TEXT,
     user_id TEXT,
     user_name TEXT,
     user_role TEXT,
     subject TEXT,
     category TEXT,
     priority TEXT,
     status TEXT,
     attachment_url TEXT,
     created_at TEXT,
     updated_at TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_turso_tickets_user ON turso_support_tickets (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_turso_tickets_status ON turso_support_tickets (status)`,
  `CREATE INDEX IF NOT EXISTS idx_turso_tickets_updated ON turso_support_tickets (updated_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_turso_tickets_number ON turso_support_tickets (ticket_number)`,

  `CREATE TABLE IF NOT EXISTS turso_support_messages (
     id TEXT PRIMARY KEY,
     ticket_id TEXT,
     sender_id TEXT,
     sender_name TEXT,
     sender_role TEXT,
     message TEXT,
     attachment_url TEXT,
     created_at TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_turso_messages_ticket ON turso_support_messages (ticket_id, created_at)`,

  `CREATE TABLE IF NOT EXISTS turso_support_reads (
     ticket_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     last_read_at TEXT,
     PRIMARY KEY (ticket_id, user_id)
   )`,
];

/**
 * Creates every table/index if missing. Safe to call on every request: the
 * promise is cached per process and re-armed only when it fails.
 */
export async function ensureTursoSchema(): Promise<{ ok: boolean; error: string | null }> {
  const client = getTursoClient();
  if (!client) return { ok: false, error: "Turso is not configured (TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are missing)" };
  if (!g.__agsTursoSchema) {
    g.__agsTursoSchema = client
      .batch(
        TURSO_SCHEMA.map((sql) => ({ sql })),
        "write",
      )
      .then(() => undefined)
      .catch((e: unknown) => {
        g.__agsTursoSchema = undefined;
        throw e;
      });
  }
  try {
    await g.__agsTursoSchema;
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Throws when Turso is not configured — use inside Turso-only code paths. */
export async function requireTurso(): Promise<Client> {
  const client = getTursoClient();
  if (!client) throw new Error("Turso is not configured (TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are missing)");
  const schema = await ensureTursoSchema();
  if (!schema.ok) throw new Error(schema.error ?? "Turso schema bootstrap failed");
  return client;
}

/* ------------------------------------------------------------------ */
/* Query helpers                                                       */
/* ------------------------------------------------------------------ */

/** SELECT that returns rows. */
export async function tursoQuery(stmt: InStatement): Promise<ResultSet> {
  const client = await requireTurso();
  return client.execute(stmt);
}

/** Single INSERT/UPDATE/DELETE. */
export async function tursoRun(stmt: InStatement): Promise<ResultSet> {
  const client = await requireTurso();
  return client.execute(stmt);
}

/** Several statements in ONE transaction. */
export async function tursoBatch(stmts: InStatement[]): Promise<ResultSet[]> {
  if (stmts.length === 0) return [];
  const client = await requireTurso();
  return client.batch(stmts, "write");
}

export const str = (row: Row, col: string): string | null => {
  const v = row[col];
  return v === null || v === undefined ? null : String(v);
};

export const num = (row: Row, col: string): number => {
  const v = row[col];
  const n = typeof v === "bigint" ? Number(v) : typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** UTC ISO-8601 with milliseconds — the canonical `created_at` format in Turso. */
export const isoNow = (): string => new Date().toISOString();

/** Normalizes a Date / timestamp string to the canonical ISO format. */
export function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const s = String(value).trim();
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
}

/** Live connectivity probe used by /api/admin/sync-now and the migration card. */
export async function tursoPing(): Promise<{ ok: boolean; ms: number | null; host: string | null; error: string | null }> {
  const status = tursoEnvStatus();
  if (!status.configured) return { ok: false, ms: null, host: status.host, error: "Turso env vars missing" };
  const t0 = Date.now();
  try {
    const schema = await ensureTursoSchema();
    if (!schema.ok) return { ok: false, ms: Date.now() - t0, host: status.host, error: schema.error };
    await tursoQuery("SELECT 1 AS ok");
    return { ok: true, ms: Date.now() - t0, host: status.host, error: null };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, host: status.host, error: e instanceof Error ? e.message.slice(0, 200) : String(e) };
  }
}
