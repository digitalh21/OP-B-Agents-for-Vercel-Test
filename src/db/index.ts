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

const rawUrl = configuredDatabaseUrl();

if (!rawUrl) {
  throw new Error("DATABASE_URL (or SUPABASE_DB_URL) is required");
}

const connectionString = sanitizeDatabaseUrl(rawUrl);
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
