export const runtime = "nodejs";
import { methodNotAllowed } from "@/lib/api";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { authorize, b2Configured } from "@/lib/b2";
import { describeDatabaseUrl } from "@/lib/db-url";
import { authBypassRole, databaseUrl, poolMax, validateEnv } from "@/lib/env";
import { resolveSupabaseEnv } from "@/lib/supabase-env";
import { bypassRole } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Sanitized database target for driver/host reporting (never throws). */
function dbTarget() {
  // The live target — no override, no fallback database.
  const target = describeDatabaseUrl(databaseUrl());
  return { host: target.host, isSupabase: target.isSupabase, database: target.database };
}

const set = (k: string) => typeof process.env[k] === "string" && process.env[k]!.trim().length > 0;

export async function GET() {
  const target = dbTarget();
  let dbStatus = "down";
  let latencyMs: number | null = null;
  try {
    const t0 = Date.now();
    await db.execute(sql`select 1`);
    latencyMs = Date.now() - t0;
    dbStatus = "up";
  } catch {
    dbStatus = "down";
  }

  const b2Auth = b2Configured() ? await authorize() : null;
  // Resolved, not raw: NEXT_PUBLIC_SUPABASE_URL is frequently mis-pasted (this
  // project ships it holding the publishable KEY), so the authoritative project
  // URL/ref is derived from DATABASE_URL when the variable is not a valid URL.
  const sb = resolveSupabaseEnv();
  const supabaseHost = sb.projectUrl ? new URL(sb.projectUrl).hostname : null;
  const supabaseRef = sb.projectRef;
  // Effective (sanitized) DB host — direct db.<ref> hosts are routed via the pooler.
  const dbMatchesSupabase = Boolean(supabaseRef && target.host.includes(supabaseRef)) || target.host.includes("pooler.supabase.com");

  return Response.json({
    // Health is judged on the database alone. Object storage is optional: when
    // Backblaze B2 is not configured, uploads fall back to Postgres
    // (storage.driver = "postgres-fallback"), so an unconfigured bucket is a
    // reported capability, not a failed healthcheck.
    ok: dbStatus === "up",
    service: "auto-growth-systems",
    brand: "Auto Growth Systems",
    database: {
      status: dbStatus,
      latencyMs,
      host: target.host,
      database: target.database,
      /** true only when the effective target is a Supabase host */
      driver: target.isSupabase ? "supabase-postgres" : "postgres",
      isSupabase: target.isSupabase,
      /** client pool size actually in effect (PGPOOL_MAX) */
      poolMax: poolMax(),
      /** role granted without credentials — null when the login gate is enforced */
      authBypassRole: authBypassRole() || bypassRole(),
    },
    supabase: {
      urlHost: supabaseHost,
      /** authoritative project URL (from env when valid, else derived from DATABASE_URL) */
      projectUrl: sb.projectUrl,
      projectRef: supabaseRef,
      /** where projectUrl came from — "derived-from-database-url" means the env var is mis-pasted */
      urlSource: sb.source,
      urlVarValid: sb.urlVarValid,
      matchesDatabase: dbMatchesSupabase,
      anonKeySet: set("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
      serviceRoleKeySet: set("SUPABASE_SERVICE_ROLE_KEY"),
      poolerRegion: (process.env.SUPABASE_POOLER_REGION ?? "").trim() || null,
      /** raw value may be mis-pasted (e.g. project ref) — app normalizes invalid values to aws-0 */
      poolerPrefixRaw: sb.poolerPrefixRaw,
      poolerPrefixEffective: sb.poolerPrefixEffective,
      effectivePoolerHost: target.host.includes("pooler.supabase.com") ? target.host : null,
      /** IPv6-only direct hosts are unreachable from most networks; the pooler is IPv4 */
      viaPooler: /pooler\.supabase\.com$/i.test(target.host),
      /** mis-pasted variables that were auto-corrected (never contains secret values) */
      issues: sb.issues,
    },
    auth: {
      authSecretSet: set("AUTH_SECRET"),
      authSecretStrong: (process.env.AUTH_SECRET ?? "").length >= 16,
    },
    env: {
      DATABASE_URL: set("DATABASE_URL"),
      AUTH_SECRET: set("AUTH_SECRET"),
      NEXT_PUBLIC_SUPABASE_URL: set("NEXT_PUBLIC_SUPABASE_URL"),
      NEXT_PUBLIC_SUPABASE_ANON_KEY: set("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
      SUPABASE_SERVICE_ROLE_KEY: set("SUPABASE_SERVICE_ROLE_KEY"),
      B2_KEY_ID: set("B2_KEY_ID"),
      B2_APP_KEY: set("B2_APP_KEY"),
      B2_BUCKET: set("B2_BUCKET"),
      B2_PUBLIC_URL: set("B2_PUBLIC_URL"),
      B2_REGION: set("B2_REGION"),
      B2_S3_REGION: set("B2_S3_REGION"),
    },
    storage: {
      driver: b2Configured() ? "backblaze-b2" : "postgres-fallback",
      bucket: process.env.B2_BUCKET ?? null,
      region: b2Auth?.s3Host.replace("s3.", "").replace(".backblazeb2.com", "") ?? null,
      s3Host: b2Auth?.s3Host ?? null,
      downloadUrl: b2Auth?.downloadUrl ?? null,
      authorizeOk: Boolean(b2Auth),
      configured: b2Configured(),
      publicUrlConfigured: set("B2_PUBLIC_URL"),
      imgur: "removed",
    },
  });
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
