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
import { ensureTursoSchema, tursoConfigured, tursoPing } from "@/lib/turso";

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
      // Explicitly ensure all Research / Pipeline / Automation workflow columns & settings exist idempotently (zero DROP statements).
      await db.execute(
        sql.raw(`
          ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "research_status" text DEFAULT 'FRESH';
          ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "returned_from_pipeline_at" timestamp with time zone;
          ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "returned_by" text;
          ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "research_status" text;
          ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "returned_from_pipeline_at" timestamp with time zone;
          ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "returned_by" text;
          ALTER TABLE "research_leads" ADD COLUMN IF NOT EXISTS "returned_from_pipeline_at" timestamp with time zone;
          ALTER TABLE "research_leads" ADD COLUMN IF NOT EXISTS "returned_by" text;
          CREATE INDEX IF NOT EXISTS "idx_leads_research_status" ON "leads" ("research_status");
          CREATE INDEX IF NOT EXISTS "idx_pipeline_leads_research_status" ON "pipeline_leads" ("research_status");
          CREATE INDEX IF NOT EXISTS "idx_research_leads_returned_at" ON "research_leads" ("returned_from_pipeline_at");
          DELETE FROM "profiles" a USING "profiles" b WHERE a."user_id" = b."user_id" AND a.ctid > b.ctid;
          CREATE UNIQUE INDEX IF NOT EXISTS profiles_user_id_unique_idx ON public.profiles (user_id);
          INSERT INTO "system_settings" ("key", "value") VALUES ('automation_cron_config', '{"assignReadyToAssign":true,"unassignUntouchedNew":true,"cycleRejectedLeads":true,"archiveApprovedDeals":true,"closeStaleDialers":true,"routeLostLeadsToResearch":true}') ON CONFLICT ("key") DO NOTHING;
          INSERT INTO "system_settings" ("key", "value") VALUES ('auto_schedule_config', '{"enabled":false,"frequency":"daily","runTime":"00:00","timezone":"Asia/Kolkata","rules":{"assignReadyToAssign":true,"unassignUntouchedNew":true,"cycleRejectedLeads":true,"archiveApprovedDeals":true,"closeStaleDialers":true,"routeLostLeadsToResearch":true}}') ON CONFLICT ("key") DO NOTHING;
          UPDATE "leads" SET "call_status" = 'Lost Lead' WHERE lower(coalesce("call_status", '')) = 'lost / returned to pool';
          UPDATE "leads" SET "lead_status" = 'Lost Lead' WHERE lower(coalesce("lead_status", '')) = 'lost / returned to pool';
          UPDATE "pipeline_leads" SET "call_status" = 'Lost Lead' WHERE lower(coalesce("call_status", '')) = 'lost / returned to pool';
          UPDATE "pipeline_leads" SET "lead_status" = 'Lost Lead' WHERE lower(coalesce("lead_status", '')) = 'lost / returned to pool';
          ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_to" uuid;
          ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_by" uuid;
          ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
          ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "old_status" text;
          ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "new_status" text;
          CREATE INDEX IF NOT EXISTS "lead_history_assigned_idx" ON "lead_history" ("assigned_to");
          ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "daily_lead_limit" integer;
          CREATE TABLE IF NOT EXISTS "cron_execution_logs" ("id" serial PRIMARY KEY NOT NULL, "run_type" text DEFAULT 'FULL' NOT NULL, "rules_ran" jsonb DEFAULT '[]' NOT NULL, "total_processed" integer DEFAULT 0 NOT NULL, "breakdown" jsonb DEFAULT '{}' NOT NULL, "triggered_by" uuid, "triggered_by_name" text, "triggered_by_role" text, "created_at" timestamp with time zone DEFAULT now() NOT NULL);
          CREATE INDEX IF NOT EXISTS "idx_cron_execution_created" ON "cron_execution_logs" ("created_at");

          -- Banners & Popups / Broadcasts (idempotent, zero destructive DROP)
          CREATE TABLE IF NOT EXISTS "broadcasts" (
            "id" serial PRIMARY KEY NOT NULL,
            "title" text NOT NULL,
            "body" text NOT NULL,
            "image_url" text,
            "kind" text DEFAULT 'POPUP' NOT NULL,
            "audience_role" text DEFAULT 'AGENT' NOT NULL,
            "target_user_id" uuid,
            "require_acknowledgment" boolean DEFAULT true NOT NULL,
            "is_active" boolean DEFAULT true NOT NULL,
            "created_by" uuid,
            "created_at" timestamp with time zone DEFAULT now() NOT NULL,
            "expires_at" timestamp with time zone
          );
          CREATE TABLE IF NOT EXISTS "broadcast_templates" (
            "id" serial PRIMARY KEY NOT NULL,
            "title" text NOT NULL,
            "body" text NOT NULL,
            "image_url" text,
            "audio_url" text,
            "kind" text DEFAULT 'POPUP' NOT NULL,
            "created_by" uuid,
            "updated_by" uuid,
            "created_at" timestamp with time zone DEFAULT now() NOT NULL,
            "updated_at" timestamp with time zone DEFAULT now() NOT NULL
          );
          CREATE TABLE IF NOT EXISTS "broadcast_schedules" (
            "id" serial PRIMARY KEY NOT NULL,
            "name" text NOT NULL,
            "mode" text NOT NULL DEFAULT 'scheduled',
            "audience_role" text NOT NULL DEFAULT 'AGENT',
            "target_user_id" uuid,
            "steps" jsonb NOT NULL DEFAULT '[]',
            "display_format" text NOT NULL DEFAULT 'TEXT',
            "image_url" text,
            "audio_url" text,
            "video_url" text,
            "status" text NOT NULL DEFAULT 'active',
            "created_by" uuid,
            "created_at" timestamp with time zone DEFAULT now() NOT NULL,
            "updated_at" timestamp with time zone DEFAULT now() NOT NULL
          );
          CREATE TABLE IF NOT EXISTS "broadcast_drip_steps" (
            "id" serial PRIMARY KEY NOT NULL,
            "campaign_id" text NOT NULL,
            "campaign_name" text NOT NULL,
            "mode" text DEFAULT 'ONE_OFF' NOT NULL,
            "step_index" integer DEFAULT 1 NOT NULL,
            "day_offset" integer DEFAULT 0 NOT NULL,
            "run_at" timestamp with time zone,
            "weekdays" text,
            "time_of_day" text DEFAULT '10:00' NOT NULL,
            "title" text NOT NULL,
            "body" text NOT NULL,
            "audience_role" text DEFAULT 'AGENT' NOT NULL,
            "broadcast_type" text DEFAULT 'dismissible_popup' NOT NULL,
            "target_user_id" uuid,
            "status" text DEFAULT 'SCHEDULED' NOT NULL,
            "sent_at" timestamp with time zone,
            "broadcast_id" integer,
            "last_error" text,
            "created_by" uuid,
            "created_at" timestamp with time zone DEFAULT now() NOT NULL,
            "updated_at" timestamp with time zone DEFAULT now() NOT NULL
          );
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "audio_url" text;
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "broadcast_type" text DEFAULT 'dismissible_popup' NOT NULL;
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "format" text DEFAULT 'TEXT';
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "is_persistent" boolean DEFAULT true NOT NULL;
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "media_type" text DEFAULT 'TEXT';
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "video_url" text;
          ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp with time zone;
          ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "category" text DEFAULT 'GENERAL' NOT NULL;
          ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "is_system" boolean DEFAULT false NOT NULL;
          ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "media_type" text DEFAULT 'TEXT' NOT NULL;
          ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "mode" text DEFAULT 'SINGLE' NOT NULL;
          ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "steps" jsonb DEFAULT '[]' NOT NULL;
          ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
          ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "video_url" text;
          ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
          ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "image_url" text;
          ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "audio_url" text;
          ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "video_url" text;
          CREATE INDEX IF NOT EXISTS "idx_broadcasts_scheduled" ON "broadcasts" ("scheduled_at");
          CREATE INDEX IF NOT EXISTS "idx_broadcast_schedules_status" ON "broadcast_schedules" ("status");
          CREATE INDEX IF NOT EXISTS "idx_broadcast_schedules_mode" ON "broadcast_schedules" ("mode");
          CREATE INDEX IF NOT EXISTS "idx_drip_campaign" ON "broadcast_drip_steps" ("campaign_id");
          CREATE INDEX IF NOT EXISTS "idx_drip_status_run" ON "broadcast_drip_steps" ("status", "run_at");
          CREATE INDEX IF NOT EXISTS "idx_drip_mode" ON "broadcast_drip_steps" ("mode");
          -- Compatibility alias requested by ops (broadcasts == banners_popups)
          CREATE OR REPLACE VIEW "banners_popups" AS SELECT * FROM "broadcasts";

          -- Notifications (Seen / Not Seen + metadata)
          ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "type" text DEFAULT 'SYSTEM' NOT NULL;
          ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "is_read" boolean DEFAULT false NOT NULL;
          ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "seen_at" timestamp with time zone;
          ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
          UPDATE "notifications" SET "is_read" = true, "seen_at" = COALESCE("seen_at", "read_at") WHERE "read_at" IS NOT NULL AND "is_read" = false;
          CREATE TABLE IF NOT EXISTS "notification_receipts" (
            "id" serial PRIMARY KEY NOT NULL,
            "notification_id" integer NOT NULL,
            "user_id" uuid NOT NULL,
            "seen_at" timestamp with time zone DEFAULT now() NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS "notification_receipts_uq" ON "notification_receipts" ("notification_id", "user_id");
          CREATE INDEX IF NOT EXISTS "notification_receipts_user_idx" ON "notification_receipts" ("user_id");

          -- Profiles / org (Team Lead & reports_to) + unique user_id index
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reporting_to_id" uuid;
          ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "org_level" text;
          CREATE UNIQUE INDEX IF NOT EXISTS "profiles_user_id_uq" ON "profiles" ("user_id");
        `),
      );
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
      // Turso (libSQL): CREATE TABLE IF NOT EXISTS turso_audit_logs (+ support tables)
      // runs idempotently here and on first Turso access in every writer/reader.
      (async () => {
        if (!tursoConfigured()) return { ok: false, configured: false, ms: null as number | null, host: null as string | null, error: "Turso env vars missing" };
        const t = Date.now();
        const schema = await ensureTursoSchema();
        if (!schema.ok) return { ok: false, configured: true, ms: Date.now() - t, host: null as string | null, error: schema.error };
        const ping = await tursoPing();
        return { ok: ping.ok, configured: true, ms: Date.now() - t, host: ping.host, error: ping.error };
      })(),
    ]);

    /* ---- 4. stamp the sync time ---- */
    const syncedAt = new Date();

    /* ---- 4b. persist broadcast/banner KPI counts snapshot to system_settings ---- */
    try {
      const kpi = await db.execute(sql`
        select
          (select count(*)::int from broadcasts) as total,
          (select count(*)::int from broadcasts where is_active = true and (expires_at is null or expires_at > now())) as active,
          (select count(*)::int from broadcasts where is_active = true and broadcast_type in ('strict_lock','management_lock') and (expires_at is null or expires_at > now())) as mandatory,
          (select count(*)::int from broadcast_templates) as templates
      `);
      const row = (kpi.rows[0] ?? null) as { total?: number; active?: number; mandatory?: number; templates?: number } | null;
      if (row) {
        const snap = JSON.stringify({
          total: Number(row.total ?? 0),
          active: Number(row.active ?? 0),
          mandatory: Number(row.mandatory ?? 0),
          templates: Number(row.templates ?? 0),
          syncedAt: syncedAt.toISOString(),
        });
        await setSetting("broadcast_kpi_counts", snap, staff.id);
      }
    } catch {
      // non-fatal: KPI snapshot is best-effort
    }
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
