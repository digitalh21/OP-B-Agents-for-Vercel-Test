import { sql } from "drizzle-orm";
import { db } from "@/db";
import { fail, handleError, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { b2Env, databaseUrl, hostOf, poolMax, validateEnv } from "@/lib/env";
import { describeDatabaseUrl } from "@/lib/db-url";
import { b2Authorize } from "@/utils/b2Storage";
import { invalidateSettings, setSetting } from "@/lib/settings";
import { logAdminAudit } from "@/lib/activity-log";
import { tursoConfigured, tursoPing } from "@/lib/turso";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/admin/sync-now — "Sync Now" from the Admin Control Panel.
 *
 * Runs the full idempotent schema/table sync against LIVE Supabase, re-validates
 * every environment variable the app reads, probes the database and Backblaze B2,
 * then stamps `system_settings.last_synced_at` with the server time. Returns the
 * per-check results and the elapsed duration so the UI can toast it.
 *
 * Nothing here is destructive: `ensureTables()` is CREATE/ALTER … IF NOT EXISTS
 * plus guarded seeds, so re-running it never drops a column or overwrites an
 * Admin's settings.
 *
 * Note on "Edge Env Variables": this app runs on the Node runtime — the Edge
 * runtime cannot host the `pg` driver — so the check reports the same
 * process.env validation that every route and server component reads.
 */
export async function POST(request: Request) {
  const started = Date.now();
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN" && staff.role !== "HR") {
      return fail("Only ADMIN or HR can run a sync", 403);
    }

    /* ---- 1. environment validation (no secrets in the response) ---- */
    const env = validateEnv();

    /* ---- 2. idempotent schema / table sync against live Supabase ---- */
    let schemaSync: { ok: boolean; ms: number; error: string | null } = { ok: false, ms: 0, error: null };
    const t0 = Date.now();
    try {
      await ensureTables();
      schemaSync = { ok: true, ms: Date.now() - t0, error: null };
    } catch (e) {
      schemaSync = { ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message.slice(0, 220) : "sync failed" };
    }

    /* ---- 3. live probes, in parallel ---- */
    const target = describeDatabaseUrl(databaseUrl());
    const anon = env.supabase.anonKeySet ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!.trim() : "";
    const [dbProbe, restProbe, b2Probe, tursoProbe] = await Promise.all([
      (async () => {
        const t = Date.now();
        try {
          const r = await db.execute<{ v: string; n: number }>(
            sql`select version() as v, (select count(*)::int from information_schema.tables where table_schema = current_schema()) as n`,
          );
          return {
            ok: true,
            ms: Date.now() - t,
            host: target.host,
            server: r.rows[0]?.v?.split(" on ")[0] ?? null,
            tables: Number(r.rows[0]?.n ?? 0),
            error: null as string | null,
          };
        } catch (e) {
          return { ok: false, ms: Date.now() - t, host: target.host, server: null, tables: 0, error: e instanceof Error ? e.message.slice(0, 180) : "unreachable" };
        }
      })(),
      (async () => {
        if (!env.supabase.projectUrl) return { ok: false, ms: null as number | null, status: null as number | null, error: "project URL not configured" };
        const t = Date.now();
        try {
          const res = await fetch(`${env.supabase.projectUrl}/auth/v1/health`, {
            headers: anon ? { apikey: anon, Authorization: `Bearer ${anon}` } : {},
            cache: "no-store",
            signal: AbortSignal.timeout(8000),
          });
          return { ok: res.ok, ms: Date.now() - t, status: res.status, error: res.ok ? null : `HTTP ${res.status}` };
        } catch (e) {
          return { ok: false, ms: Date.now() - t, status: null, error: e instanceof Error ? e.message.slice(0, 140) : "unreachable" };
        }
      })(),
      (async () => {
        const cfg = b2Env();
        if (!cfg.configured) return { ok: false, ms: null as number | null, bucket: null as string | null, region: cfg.region, error: "B2 not configured" };
        const t = Date.now();
        const acct = await b2Authorize(true);
        return {
          ok: Boolean(acct),
          ms: Date.now() - t,
          bucket: cfg.bucket,
          region: acct?.region ?? cfg.region,
          error: acct ? null : "b2_authorize_account rejected the credentials",
        };
      })(),
      // Turso (libSQL): also creates the audit/support tables idempotently.
      (async () => {
        if (!tursoConfigured()) return { ok: false, configured: false, ms: null as number | null, host: null as string | null, error: "Turso env vars missing" };
        const t = Date.now();
        const ping = await tursoPing();
        return { ok: ping.ok, configured: true, ms: Date.now() - t, host: ping.host, error: ping.error };
      })(),
    ]);

    /* ---- 4. stamp the sync time ---- */
    const syncedAt = new Date();
    await setSetting("last_synced_at", syncedAt.toISOString(), staff.id);
    invalidateSettings();

    const durationMs = Date.now() - started;
    const problems = [
      ...env.problems,
      ...(schemaSync.ok ? [] : [`Schema sync failed: ${schemaSync.error}`]),
      ...(dbProbe.ok ? [] : [`Supabase DB unreachable: ${dbProbe.error}`]),
      ...(restProbe.ok ? [] : [`Supabase Auth/REST gateway: ${restProbe.error}`]),
      ...(b2Probe.ok ? [] : [`Backblaze B2: ${b2Probe.error}`]),
      // An unconfigured Turso is a pending capability, not a failure.
      ...(tursoProbe.configured && !tursoProbe.ok ? [`Turso: ${tursoProbe.error}`] : []),
    ];

    // Genuine audit entry for the action itself — shows up in Admin & Profile Logs.
    await logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Staff", role: staff.role },
      action: problems.length === 0 ? "PLATFORM_SYNCED" : "PLATFORM_SYNC_ISSUES",
      targetType: "system",
      targetId: "sync-now",
      detail: problems.length === 0 ? "Manual Sync Now completed clean" : `Manual Sync Now completed with ${problems.length} issue(s)`,
      meta: { durationMs, schemaSyncMs: schemaSync.ms, dbMs: dbProbe.ms, problems: problems.slice(0, 10) },
      request,
    });

    const payload = {
      syncedAt: syncedAt.toISOString(),
      durationMs,
      schemaSync,
      supabase: {
        db: { ok: dbProbe.ok, ms: dbProbe.ms, host: dbProbe.host, server: dbProbe.server, tables: dbProbe.tables, poolMax: poolMax(), error: dbProbe.error },
        auth: { ok: restProbe.ok, ms: restProbe.ms, status: restProbe.status, projectUrl: env.supabase.projectUrl, ref: env.supabase.ref ?? null, error: restProbe.error },
      },
      env: {
        // "Edge env variables" == the process env every route/server component reads.
        ok: env.problems.length === 0,
        runtime: "nodejs",
        vars: env.vars.map((v) => ({ key: v.key, state: v.state, note: v.note })),
        problems: env.problems,
        databaseHost: hostOf(databaseUrl()),
      },
      b2: b2Probe,
      turso: tursoProbe,
      problems,
      healthy: problems.length === 0,
    };

    // Persist the slim, secret-free result so the Control Panel paints the last
    // probe's tiles on page load instead of empty placeholders. Fail-open.
    try {
      await setSetting("last_sync_result", JSON.stringify(payload), staff.id);
    } catch (persistError) {
      console.error("[sync-now] could not persist last_sync_result", persistError instanceof Error ? persistError.message : persistError);
    }

    return ok(payload);
  } catch (error) {
    return handleError(error);
  }
}

/** GET — the stored last-sync stamp plus a quick live status, for the card. */
export async function GET() {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN" && staff.role !== "HR" && staff.role !== "MANAGER") {
      return fail("Staff access required", 403);
    }
    const rows = await db
      .execute<{ key: string; value: string }>(sql`select "key", "value" from "system_settings" where "key" in ('last_synced_at', 'last_sync_result')`);
    const stamp = rows.rows.find((r) => r.key === "last_synced_at")?.value ?? null;
    let lastSync: unknown = null;
    const raw = rows.rows.find((r) => r.key === "last_sync_result")?.value;
    if (raw) {
      try {
        lastSync = JSON.parse(raw);
      } catch {
        lastSync = null; // corrupt row — the card just falls back to "not probed"
      }
    }
    return ok({ lastSyncedAt: stamp, lastSync });
  } catch (error) {
    return handleError(error);
  }
}
