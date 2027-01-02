import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { poolMax, databaseUrl as configuredDatabaseUrl, hostOf } from "@/lib/env";
import { sanitizeDatabaseUrl } from "@/lib/db-url";

/**
 * The single Postgres connection pool for the whole server process.
 *
 * ONE instance, created once and cached on globalThis so Next.js hot reloads and
 * repeated module evaluation never open a second pool. Every route handler,
 * server component and lib module imports this same `db`.
 *
 * There is no override and no fallback database: the app always dials the live
 * Supabase project. `sanitizeDatabaseUrl` is a correctness step, not a redirect —
 * it percent-encodes dashboard-pasted passwords and rewrites the IPv6-only
 * direct host (db.<ref>.supabase.co) to the IPv4 pooler, which is the only host
 * that is reachable from normal networks.
 */

/**
 * Cloudflare-native connection source of truth.
 *
 * On Workers (@opennextjs/cloudflare + Hyperdrive) the bound secret arrives as
 * process.env.HYPERDRIVE_CONNECTION_STRING — that is the zero-Vercel path: the same pg pool
 * runs directly on Cloudflare and no /api/internal proxy or INTERNAL_ORIGIN is involved.
 * Everywhere else DATABASE_URL / SUPABASE_DB_URL (src/lib/env.ts) still wins, so nothing
 * changes for Vercel, Supabase-managed or self-hosted deployments.
 */
const hyperdriveUrl = (() => {
  const raw = String(process.env.HYPERDRIVE_CONNECTION_STRING ?? "").trim();
  return raw.startsWith("postgres") ? raw : "";
})();

/**
 * Import is deliberately NON-FATAL.
 *
 * `@/db` used to `throw new Error("DATABASE_URL … is required")` at module scope. Roughly a
 * third of the app imports it (bootstrap, api helpers, every Postgres worker, settings,
 * diagnostics), so a deployment without the variable — an Arena.ai preview, a Cloudflare Pages
 * build with no Postgres route in the bundle, or a host still waiting on secrets, crashed the
 * entire server at import time: a blank page rather than a degraded one.
 *
 * The module now always evaluates. With no URL configured the pool is pointed at an unroutable
 * loopback so every query rejects quickly as an ordinary, catchable error — which
 * src/lib/db-dialect.ts turns into safe defaults (0 / null / false) and the Admin panel turns
 * into per-table badges. `dbStatus()` exposes the reason. Optional DB env vars can no longer
 * hard-crash any platform.
 */
const rawUrl = configuredDatabaseUrl() || hyperdriveUrl;

/** Address that resolves but never accepts, used only when Postgres is unconfigured. */
const UNROUTABLE = "postgresql://ags:ags@127.0.0.1:1/ags_unconfigured";

const dbUnconfiguredReason = rawUrl ? null : "DATABASE_URL (or SUPABASE_DB_URL) is not set on this host";

const connectionString = sanitizeDatabaseUrl(rawUrl || UNROUTABLE);

/**
 * Whether Postgres is actually available in this runtime, plus why not. Callers that can do
 * something better than crash (the Admin panel, stats cards, health checks) read this first.
 */
export function dbStatus(): { ok: boolean; host: string | null; reason: string | null; configured: boolean } {
  if (dbUnconfiguredReason) return { ok: false, host: null, reason: dbUnconfiguredReason, configured: false };
  try {
    return { ok: true, host: hostOf(connectionString) ?? null, reason: null, configured: true };
  } catch {
    return { ok: false, host: null, reason: "DATABASE_URL could not be parsed", configured: true };
  }
}

if (dbUnconfiguredReason) {
  console.warn("[db] " + dbUnconfiguredReason + " — Postgres reads degrade to 0/null/false instead of crashing.");
}
const host = hostOf(connectionString) ?? "";

// Supabase terminates TLS on both the direct host and the pooler.
const needsTls = host.endsWith("supabase.com") || host.endsWith("supabase.co");

const globalForDb = globalThis as typeof globalThis & {
  __agsPostgresPool?: Pool;
};

export const pool =
  globalForDb.__agsPostgresPool ??
  new Pool({
    connectionString,
    ...(needsTls ? { ssl: { rejectUnauthorized: false } } : {}),
    // Sized for a long-lived Node server talking to a remote pooler. Each query
    // costs a full ap-southeast-1 round trip (~165 ms measured), so a pool of 1
    // serializes every parallel query on a page — PGPOOL_MAX=1 was the single
    // biggest self-inflicted latency source here. Clamped 1..30 by poolMax().
    max: poolMax(),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 15_000,
    // Reclaims half-open sockets left behind by pooler/LB idle timeouts instead
    // of handing a dead connection to the next query.
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    allowExitOnIdle: true,
    application_name: "auto-growth-systems",
    // Fail fast on a runaway query rather than pinning a pooled backend.
    statement_timeout: 30_000,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__agsPostgresPool = pool;
}

export const db = drizzle(pool);
