import { sql } from "drizzle-orm";
import { db } from "@/db";
import { describeDatabaseUrl, sanitizeDatabaseUrl } from "@/lib/db-url";
import { databaseUrl, poolMax, validateEnv } from "@/lib/env";
import { resolveSupabaseEnv } from "@/lib/supabase-env";
import { b2Authorize, b2PublicUrl, getB2Config, resolveB2Config } from "@/utils/b2Storage";

export type EnvStatus = "ok" | "missing" | "invalid";
export type EnvEntry = { key: string; value: string; secret: boolean; set: boolean; status: EnvStatus; note: string | null };

/** Live probe result for an external service. */
export type Probe = {
  reachable: boolean;
  status: number | null;
  latencyMs: number | null;
  error: string | null;
};

/** Tables the CRM reads and writes directly on Supabase — verified live. */
export const CRITICAL_TABLES = [
  "leads",
  "system_settings",
  "niches",
  "tickets",
  "ticket_messages",
  "approvals",
  "users",
  "uploads",
] as const;

export type TableCheck = { table: string; exists: boolean; readable: boolean; rows: number | null; error: string | null };

export type Diagnostics = {
  database: {
    status: "up" | "down";
    latencyMs: number | null;
    host: string;
    database: string;
    driver: string;
    user: string | null;
    version: string | null;
    serverTime: string | null;
    error: string | null;
    /** connection string with the password masked */
    connection: string;
    /** client pool size actually in effect after the PGPOOL_MAX floor */
    poolMax: number;
    /** true when the effective host is Supabase (direct or pooler) */
    isSupabase: boolean;
    /** true when the effective host is the IPv4 session pooler rather than the IPv6-only direct host */
    viaPooler: boolean;
  };
  supabase: {
    projectUrl: string | null;
    projectRef: string | null;
    /** whether projectUrl came from the env var or had to be derived */
    urlSource: "env" | "derived-from-database-url" | "missing";
    urlVarValid: boolean;
    anonKeySet: boolean;
    serviceRoleKeySet: boolean;
    poolerPrefixRaw: string | null;
    poolerPrefixEffective: string;
    poolerPrefixValid: boolean;
    poolerRegion: string | null;
    poolerRegionValid: boolean;
    /** live HTTPS probe of the project's GoTrue health endpoint */
    rest: Probe;
    matchesDatabase: boolean;
  };
  storage: {
    driver: "backblaze-b2" | "postgres-fallback";
    configured: boolean;
    bucket: string | null;
    /** region as written in the env (may be a loose label) */
    regionRaw: string | null;
    /** authoritative region from b2_authorize_account */
    regionEffective: string | null;
    s3Host: string | null;
    downloadUrl: string | null;
    authorizeOk: boolean;
    latencyMs: number | null;
    publicUrlRaw: string | null;
    /** the base actually used to build stored file URLs */
    publicUrlEffective: string | null;
    /** sample stored URL for a hypothetical object key */
    sampleUrl: string | null;
    error: string | null;
  };
  /** per-table existence + readability + row count on the live database */
  tables: TableCheck[];
  env: EnvEntry[];
  /** actionable problems, safe to render (never contains secret values) */
  issues: string[];
  generatedAt: string;
};

/** Masks a connection string, keeping host/user/database but never the password. */
function maskConnection(raw: string | undefined): string {
  const s = sanitizeDatabaseUrl(raw);
  try {
    const u = new URL(s);
    return `${u.protocol}//${decodeURIComponent(u.username)}:••••••@${u.host}${u.pathname}`;
  } catch {
    return "unconfigured";
  }
}

const SECRET_KEY = /(SECRET|KEY|PASSWORD|TOKEN|DATABASE_URL|DB_URL|PRIVATE)/i;

/**
 * Environment report for the Admin Control Panel.
 *
 * There is exactly ONE validation implementation — src/lib/env.ts — and this is
 * a thin adapter to the shape the panel renders. Duplicating the rules here is
 * how the two lists drifted apart in the first place. Values are masked at the
 * source, so no secret ever reaches the browser.
 */
export function loadedEnv(): EnvEntry[] {
  return validateEnv().vars.map((v) => ({
    key: v.key,
    set: v.state !== "missing",
    secret: SECRET_KEY.test(v.key),
    status: v.state,
    note: v.note,
    value: v.shown,
  }));
}

/** HTTPS GET with a hard timeout — never throws. */
async function probe(url: string, headers: Record<string, string> = {}, timeoutMs = 8000): Promise<Probe> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, {
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return { reachable: res.ok, status: res.status, latencyMs: Date.now() - t0, error: res.ok ? null : `HTTP ${res.status}` };
  } catch (e) {
    return { reachable: false, status: null, latencyMs: Date.now() - t0, error: e instanceof Error ? e.message : "request failed" };
  }
}

/**
 * Verifies each critical table exists, is readable, and reports its row count.
 *
 * ONE round-trip for the whole set via UNION ALL — eight sequential counts cost
 * ~1.3 s against a remote pooler at ~165 ms per query. If the combined query
 * fails (a table genuinely missing, which aborts the whole statement) it falls
 * back to per-table checks IN PARALLEL so the report still names the culprit.
 */
async function checkTables(): Promise<TableCheck[]> {
  const union = CRITICAL_TABLES.map((t) => `select '${t}' as "table", count(*)::int as n from "${t}"`).join(" union all ");
  try {
    const r = await db.execute<{ table: string; n: number }>(sql.raw(union));
    const byName = new Map((r.rows as Array<{ table: string; n: number }>).map((x) => [x.table, x.n]));
    return CRITICAL_TABLES.map((t) => ({ table: t, exists: byName.has(t), readable: byName.has(t), rows: byName.get(t) ?? null, error: byName.has(t) ? null : "not returned" }));
  } catch {
    const results = await Promise.all(
      CRITICAL_TABLES.map(async (table): Promise<TableCheck> => {
        try {
          const r = await db.execute<{ n: number }>(sql.raw(`select count(*)::int as n from "${table}"`));
          return { table, exists: true, readable: true, rows: r.rows[0]?.n ?? null, error: null };
        } catch (e) {
          const msg = e instanceof Error ? e.message : "query failed";
          return { table, exists: !/does not exist/i.test(msg), readable: false, rows: null, error: msg.slice(0, 160) };
        }
      }),
    );
    return results;
  }
}

export async function getDiagnostics(): Promise<Diagnostics> {
  const target = describeDatabaseUrl(databaseUrl());
  const sb = resolveSupabaseEnv();

  // Live Supabase REST probe. The API gateway rejects anonymous calls with 401,
  // so the publishable/anon key is sent as both `apikey` and a Bearer token —
  // this proves the project URL, the key and the gateway are all correct.
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  const restHeaders: Record<string, string> = anonKey ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` } : {};

  /* ---- four independent live checks, fired together ----
     Each costs a full round trip (DB) or an external HTTPS call (REST, B2).
     Run sequentially this report took ~2.5 s; in parallel it costs the slowest
     single check. */
  const [dbInfo, rest, b2, tables] = await Promise.all([
    (async () => {
      const t = Date.now();
      try {
        const res = await db.execute<{ u: string; v: string; t: string }>(
          sql`select current_user as u, version() as v, now()::text as t`,
        );
        return { ok: true as const, latencyMs: Date.now() - t, row: res.rows[0] ?? null, error: null as string | null };
      } catch (e) {
        return { ok: false as const, latencyMs: null, row: null, error: e instanceof Error ? e.message : "connection failed" };
      }
    })(),
    sb.projectUrl
      ? probe(`${sb.projectUrl}/auth/v1/health`, restHeaders)
      : Promise.resolve({ reachable: false, status: null, latencyMs: null, error: "project URL unknown" } as Probe),
    (async () => {
      const t = Date.now();
      const a = await b2Authorize();
      return { account: a, latencyMs: a ? Date.now() - t : null };
    })(),
    checkTables(),
  ]);

  const status: "up" | "down" = dbInfo.ok ? "up" : "down";
  const latencyMs = dbInfo.latencyMs;
  const user = dbInfo.row?.u ?? null;
  const version = dbInfo.row?.v?.split(" on ")[0] ?? null;
  const serverTime = dbInfo.row?.t ?? null;
  const dbError = dbInfo.error;

  const b2Latency = b2.latencyMs;
  const b2Account = b2.account;

  // resolveB2Config() reuses the cached authorize response — no extra network.
  const cfg = getB2Config();
  const resolved = await resolveB2Config();
  let sampleUrl: string | null = null;
  const publicUrlEffective: string | null = cfg?.publicUrl ?? b2Account?.downloadUrl ?? null;
  if (resolved) {
    try {
      sampleUrl = b2PublicUrl("diagnostics/sample.png", resolved);
    } catch {
      sampleUrl = null;
    }
  }

  // One authoritative list of everything wrong with the environment.
  const report = validateEnv();
  const issues: string[] = [...report.problems];
  if (status !== "up") issues.push(`Database is DOWN: ${dbError ?? "unknown error"}`);
  if (sb.projectUrl && !rest.reachable) {
    issues.push(
      rest.status === 401 || rest.status === 403
        ? `Supabase REST API responded ${rest.status} — the project URL resolves but the anon key was rejected.`
        : `Supabase REST API not reachable (${rest.error ?? "unknown"}).`,
    );
  }
  if (cfg && !b2Account) issues.push("Backblaze B2 credentials were rejected by b2_authorize_account — uploads will fall back to Postgres.");
  if (!cfg) issues.push("Backblaze B2 is not configured (B2_KEY_ID / B2_APP_KEY / B2_BUCKET) — file storage falls back to Postgres.");
  for (const t of tables) if (!t.readable) issues.push(`Table "${t.table}" is not readable: ${t.error ?? "unknown"}`);
  const secret = process.env.AUTH_SECRET?.trim() ?? "";
  if (secret.length < 16) issues.push("AUTH_SECRET is missing or shorter than 16 characters.");

  return {
    database: {
      status,
      latencyMs,
      host: target.host,
      database: target.database,
      driver: target.isSupabase ? "Supabase Postgres" : "PostgreSQL",
      user,
      version,
      serverTime,
      error: dbError,
      connection: maskConnection(databaseUrl()),
      /** client pool size actually in effect after the PGPOOL_MAX floor */
      poolMax: poolMax(),
      isSupabase: target.isSupabase,
      viaPooler: /pooler\.supabase\.com$/i.test(target.host),
    },
    supabase: {
      projectUrl: sb.projectUrl,
      projectRef: sb.projectRef,
      urlSource: sb.source,
      urlVarValid: sb.urlVarValid,
      anonKeySet: sb.anonKeySet,
      serviceRoleKeySet: sb.serviceRoleKeySet,
      poolerPrefixRaw: sb.poolerPrefixRaw,
      poolerPrefixEffective: sb.poolerPrefixEffective,
      poolerPrefixValid: sb.poolerPrefixValid,
      poolerRegion: sb.poolerRegion,
      poolerRegionValid: sb.poolerRegionValid,
      rest,
      matchesDatabase: Boolean(sb.projectRef && target.host.includes(sb.projectRef)) || /pooler\.supabase\.com$/i.test(target.host),
    },
    storage: {
      driver: cfg ? "backblaze-b2" : "postgres-fallback",
      configured: Boolean(cfg),
      bucket: cfg?.bucket ?? null,
      regionRaw: process.env.B2_S3_REGION?.trim() || process.env.B2_REGION?.trim() || null,
      regionEffective: b2Account?.region ?? cfg?.region ?? null,
      s3Host: b2Account?.s3Host ?? cfg?.host ?? null,
      downloadUrl: b2Account?.downloadUrl ?? null,
      authorizeOk: Boolean(b2Account),
      latencyMs: b2Latency,
      publicUrlRaw: process.env.B2_PUBLIC_URL?.trim() || null,
      publicUrlEffective,
      sampleUrl,
      error: cfg && !b2Account ? "b2_authorize_account rejected the credentials" : null,
    },
    tables,
    env: loadedEnv(),
    issues,
    generatedAt: new Date().toISOString(),
  };
}
