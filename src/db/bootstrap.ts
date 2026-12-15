import { sql } from "drizzle-orm";
import { db } from "@/db";
import { BOOTSTRAP_SQL } from "@/db/bootstrap-sql";

let applied: Promise<void> | null = null;

/**
 * Ensures every table and index exists.
 *
 * Runs once per process and is idempotent, so a brand-new Postgres or Supabase
 * project self-provisions on the first request instead of returning 500s.
 */
export async function ensureTables() {
  if (!applied) {
    applied = (async () => {
      // One-time migration: the legacy pipeline workflow table used to be
      // called "leads". Free that name for the strict 18-column lead sheet.
      const legacy = await db.execute(sql`
        select
          exists (select 1 from information_schema.columns
                  where table_schema = current_schema() and table_name = 'leads' and column_name = 'business_name') as legacy_leads,
          exists (select 1 from information_schema.tables
                  where table_schema = current_schema() and table_name = 'pipeline_leads') as has_pipeline
      `);
      const flags = legacy.rows[0] as { legacy_leads?: boolean; has_pipeline?: boolean } | undefined;
      if (flags?.legacy_leads && !flags?.has_pipeline) {
        await db.execute(sql.raw('ALTER TABLE "leads" RENAME TO "pipeline_leads"'));
      }

      const statements = BOOTSTRAP_SQL.split(";")
        .map((chunk) =>
          chunk
            .split("\n")
            .filter((line) => !line.trim().startsWith("--"))
            .join("\n")
            .trim(),
        )
        .filter(Boolean);

      // Execute in batches: 131 sequential round-trips to a remote (Supabase)
      // pooler cost ~22s on a cold process — the #1 login-speed killer.
      // Statements in a batch still run in order on the server, so table ->
      // index dependencies are preserved. If a batch fails, fall back to
      // one-by-one so the exact failing statement surfaces (and is reported).
      const BATCH_SIZE = 40;
      for (let i = 0; i < statements.length; i += BATCH_SIZE) {
        const batch = statements.slice(i, i + BATCH_SIZE);
        try {
          await db.execute(sql.raw(batch.join(";\n") + ";"));
        } catch {
          for (const statement of batch) {
            await db.execute(sql.raw(statement));
          }
        }
      }


      // ---------------------------------------------------------------
      // Guarded, non-destructive sync blocks.
      // Every dynamic piece below either checks pg_catalog/information_schema
      // first or swallows errors into a NOTICE — so a live project with an
      // older shape can never error, and nothing destructive ever runs.
      // ---------------------------------------------------------------

      // system_settings_singleton — create OR REPLACE, never drop. If the live
      // view has an older column list, CREATE OR REPLACE cannot succeed, so the
      // block catches and reports via NOTICE instead of throwing.
      await db.execute(
        sql.raw(`
DO $singleton$
BEGIN
  CREATE OR REPLACE VIEW "system_settings_singleton" AS
  SELECT 1 AS id,
    COALESCE(MAX(value) FILTER (WHERE key = 'click_quota_enabled'), 'true')::boolean AS click_quota_enabled,
    COALESCE(MAX(value) FILTER (WHERE key = 'daily_click_quota'), '50')::int AS daily_click_quota,
    COALESCE(MAX(value) FILTER (WHERE key = 'secure_link_enabled'), 'true')::boolean AS hover_url_concealment_enabled,
    COALESCE(MAX(value) FILTER (WHERE key = 'security_guard_enabled'), 'true')::boolean AS banking_security_enabled,
    COALESCE(MAX(value) FILTER (WHERE key = 'live_activity_enabled'), 'true')::boolean AS live_activity_tracking_enabled,
    COALESCE(MAX(value) FILTER (WHERE key = 'popup_enabled'), 'false')::boolean AS maintenance_popup_enabled,
    COALESCE(MAX(value) FILTER (WHERE key = 'popup_title'), 'System Maintenance') AS maintenance_title,
    COALESCE(MAX(value) FILTER (WHERE key = 'popup_message'), 'Our CRM is undergoing scheduled maintenance.') AS maintenance_message,
    COALESCE(MAX(value) FILTER (WHERE key = 'lead_status_display_mode'), 'dropdown') AS lead_status_display_mode,
    MAX(updated_at) AS updated_at
  FROM "system_settings";
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'system_settings_singleton kept as-is: %', SQLERRM;
END
$singleton$;
`),
      );

      // enforce_new_status_on_assign — CREATE OR REPLACE (no drop, no table rewrite).
      // Uses to_jsonb() so it is safe on ANY table shape (missing columns are skipped).
      await db.execute(
        sql.raw(`
CREATE OR REPLACE FUNCTION enforce_new_status_on_assign() RETURNS trigger AS $fn$
BEGIN
  IF (to_jsonb(NEW)->>'assigned_agent_id') IS NOT NULL
     AND (to_jsonb(NEW)->>'assigned_agent_id') <> ''
     AND (TG_OP = 'INSERT' OR (to_jsonb(OLD)->>'assigned_agent_id') IS DISTINCT FROM (to_jsonb(NEW)->>'assigned_agent_id')) THEN
    IF to_jsonb(NEW) ? 'lead_status'     THEN NEW.lead_status     := 'New'; END IF;
    IF to_jsonb(NEW) ? 'pipeline_status' THEN NEW.pipeline_status := 'New'; END IF;
    IF to_jsonb(NEW) ? 'call_status'     THEN NEW.call_status     := 'New'; END IF;
    IF to_jsonb(NEW) ? 'pool_status'     THEN NEW.pool_status     := 'assigned'; END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Non-destructive: never abort the INSERT/UPDATE that fired us.
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION leads_assignment_reset() RETURNS trigger AS $fn$
BEGIN
  IF NEW.assigned_agent_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.assigned_agent_id IS DISTINCT FROM NEW.assigned_agent_id) THEN
    NEW.pipeline_status := 'New';
    NEW.lead_status := 'New';
    NEW.call_status := 'New';
    NEW.pool_status := 'assigned';
  ELSIF NEW.assigned_agent_id IS NULL AND (TG_OP = 'INSERT' OR OLD.assigned_agent_id IS NOT NULL) THEN
    IF COALESCE(to_jsonb(NEW)->>'research_status', '') NOT IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS')
       AND COALESCE(NEW.pool_status, '') <> 'RETURNED_TO_RESEARCH' THEN
      NEW.pool_status := 'open';
    END IF;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sync_lead_stage_aliases() RETURNS trigger AS $fn$
BEGIN
  IF COALESCE(to_jsonb(NEW)->>'research_status', '') IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS')
     OR COALESCE(NEW.pool_status, '') = 'RETURNED_TO_RESEARCH' THEN
    NEW.lead_status := COALESCE(NEW.lead_status, 'RETURNED');
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.pipeline_status IS NOT NULL
     AND NEW.pipeline_status IS DISTINCT FROM OLD.pipeline_status
     AND NEW.lead_status IS NOT DISTINCT FROM OLD.lead_status THEN
    NEW.lead_status := NEW.pipeline_status;
  ELSE
    NEW.pipeline_status := COALESCE(NEW.lead_status, 'New');
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;
`),
      );

      // Trigger on leads — create only if missing (no DROP TRIGGER anywhere).
      await db.execute(
        sql.raw(`
DO $leads_trg$
BEGIN
  IF to_regclass('public.leads') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'leads_assign_status_sync' AND NOT tgisinternal) THEN
    CREATE TRIGGER leads_assign_status_sync
      BEFORE INSERT OR UPDATE OF assigned_agent_id ON public.leads
      FOR EACH ROW EXECUTE FUNCTION enforce_new_status_on_assign();
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'leads_assign_status_sync not created: %', SQLERRM;
END
$leads_trg$;
`),
      );

      // Trigger on pipeline_leads — only when the table exists and trigger missing.
      await db.execute(
        sql.raw(`
DO $pipeline_trg$
BEGIN
  IF to_regclass('public.pipeline_leads') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'leads_assign_status_sync_pipeline' AND NOT tgisinternal) THEN
    CREATE TRIGGER leads_assign_status_sync_pipeline
      BEFORE INSERT OR UPDATE OF assigned_agent_id ON public.pipeline_leads
      FOR EACH ROW EXECUTE FUNCTION enforce_new_status_on_assign();
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'leads_assign_status_sync_pipeline not created: %', SQLERRM;
END
$pipeline_trg$;
`),
      );

      // Requested-schema extras that cannot live in BOOTSTRAP_SQL (its naive
      // ";" splitter would break $$ bodies): ticket_messages FK + alias sync.
      // Each is sent as ONE raw query, so internal semicolons are preserved.
      await db.execute(
        sql.raw(`
          DO $do$
          BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ticket_messages_ticket_fk') THEN
              ALTER TABLE "ticket_messages"
                ADD CONSTRAINT "ticket_messages_ticket_fk"
                FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE CASCADE;
            END IF;
          END $do$
        `),
      );
      await db.execute(
        sql.raw(`
          CREATE OR REPLACE FUNCTION sync_ticket_message_aliases() RETURNS trigger AS $fn$
          BEGIN
            IF NEW.sender_id IS NULL AND NEW.from_user_id IS NOT NULL THEN
              NEW.sender_id := NEW.from_user_id::text;
            ELSIF NEW.from_user_id IS NULL AND NEW.sender_id IS NOT NULL THEN
              BEGIN
                NEW.from_user_id := NEW.sender_id::uuid;
              EXCEPTION WHEN invalid_text_representation THEN
                NEW.from_user_id := NULL;
              END;
            END IF;
            IF NEW.message IS NULL THEN NEW.message := NEW.body; END IF;
            IF NEW.body IS NULL THEN NEW.body := NEW.message; END IF;
            RETURN NEW;
          END;
          $fn$ LANGUAGE plpgsql;
          DO $tmsg_trg$
          BEGIN
            IF to_regclass('public.ticket_messages') IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'ticket_messages_alias_sync' AND NOT tgisinternal) THEN
              CREATE TRIGGER ticket_messages_alias_sync
                BEFORE INSERT OR UPDATE ON "ticket_messages"
                FOR EACH ROW EXECUTE FUNCTION sync_ticket_message_aliases();
            END IF;
          END $tmsg_trg$;
        `),
      );
    })().catch((error) => {
      applied = null;
      throw error;
    });
  }
  return applied;
}
