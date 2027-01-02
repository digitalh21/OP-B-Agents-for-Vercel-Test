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
      // One-time migration: the legacy pipeline workflow table used to be called "leads".
      //
      // This probe used to run raw information_schema in a try/catch-free path. It is the
      // FIRST statement the app issues (ensureTables() is called by ~20 routes and the app
      // layout), so on a pooler role that denies information_schema, on SQLite, or before
      // the DB is configured it threw "Failed query", the rejected promise was memoised for
      // the life of the process, and the Admin Control Panel / dashboard stayed broken until
      // a restart. Detection and the rename are now both individually fault-tolerant and a
      // failure simply means 'nothing to migrate'.
      let legacyLeads = false;
      let hasPipeline = false;
      try {
        const cols = await db.execute(sql`
          select 1 as x from information_schema.columns
          where table_schema = current_schema() and table_name = 'leads' and column_name = 'business_name' limit 1`,
        );
        legacyLeads = cols.rows.length > 0;
      } catch {
        legacyLeads = false;
      }
      try {
        const tbl = await db.execute(sql`
          select 1 as x from information_schema.tables
          where table_schema = current_schema() and table_name = 'pipeline_leads' limit 1`,
        );
        hasPipeline = tbl.rows.length > 0;
      } catch {
        hasPipeline = false;
      }
      if (legacyLeads && !hasPipeline) {
        try {
          await db.execute(sql.raw('ALTER TABLE "leads" RENAME TO "pipeline_leads"'));
        } catch (e) {
          console.warn('[bootstrap] legacy leads rename skipped:', e instanceof Error ? e.message : String(e));
        }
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

      // Fresh-database safety: every CREATE TABLE runs first, then everything
      // else in its authored order. Three ALTER TABLE ... ADD COLUMN statements
      // (broadcast_templates.theme/type, broadcast_schedules.completed_at) are
      // authored BEFORE the table they touch is created, which made the whole
      // bootstrap abort with `relation "broadcast_templates" does not exist` on
      // an empty Postgres — the bug was invisible on Supabase, where those
      // tables already existed. There are no foreign keys in this DDL, so
      // hoisting all creates changes nothing for an existing database
      // (everything is IF NOT EXISTS) and makes a blank one self-provision.
      const isCreateTable = (statement: string) => /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"/i.test(statement);
      const orderedStatements = [
        ...statements.filter(isCreateTable),
        ...statements.filter((statement) => !isCreateTable(statement)),
      ];

      // Execute in batches: 131 sequential round-trips to a remote (Supabase)
      // pooler cost ~22s on a cold process — the #1 login-speed killer.
      // Statements in a batch still run in order on the server, so table ->
      // index dependencies are preserved. If a batch fails, fall back to
      // one-by-one so the exact failing statement surfaces (and is reported).
      const BATCH_SIZE = 40;
      for (let i = 0; i < orderedStatements.length; i += BATCH_SIZE) {
        const batch = orderedStatements.slice(i, i + BATCH_SIZE);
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

      // Unique-constraint name parity with src/db/schema.ts.
      // The older DDL declared these inline as UNIQUE, so Postgres auto-named
      // them "<table>_<column>_key" while Drizzle expects
      // "<table>_<column>_unique". drizzle-kit therefore believed the
      // constraints were missing and asked (interactively) whether to TRUNCATE
      // the table before adding them — which aborts an unattended
      // `drizzle-kit push`. Renaming keeps the data and both names intact;
      // it lives in a DO block because ALTER ... RENAME has no IF EXISTS form.
      await db.execute(
        sql.raw(`
DO $uniqnames$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('leads'::regclass, 'leads_lead_code_key', 'leads_lead_code_unique'),
      ('profiles'::regclass, 'profiles_user_id_key', 'profiles_user_id_unique')
    ) AS v(tbl, old_name, new_name)
  LOOP
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.old_name AND conrelid = r.tbl)
       AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.new_name AND conrelid = r.tbl) THEN
      EXECUTE format('ALTER TABLE %s RENAME CONSTRAINT %I TO %I', r.tbl, r.old_name, r.new_name);
    END IF;
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'unique constraint rename skipped: %', SQLERRM;
END
$uniqnames$;
`),
      );

      // Enum-backed columns declared in src/db/schema.ts.
      // The bulk DDL above creates everything as text (deliberately simple and
      // idempotent), but Drizzle declares four enum types and types three
      // columns with them — so `drizzle-kit push` always reported a diff and
      // tried to CREATE TYPE / ALTER COLUMN with no USING clause, which fails
      // on a populated table. Creating the types and casting the columns here
      // (only while they are still text, so already-converted databases are
      // untouched) leaves the database byte-for-byte in sync with the Drizzle
      // schema. wallet_transactions is a plain SELECT * view and must be
      // dropped/recreated around the transactions.type cast.
      await db.execute(
        sql.raw(`
DO $enums$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE t.typname = 'approval_status' AND n.nspname = 'public') THEN
    CREATE TYPE "approval_status" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE t.typname = 'lead_status' AND n.nspname = 'public') THEN
    CREATE TYPE "lead_status" AS ENUM ('NEW', 'IN_PROGRESS', 'CALLBACK', 'PAYMENT_PENDING', 'CLOSED', 'REJECTED', 'NOT_INTERESTED');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE t.typname = 'transaction_type' AND n.nspname = 'public') THEN
    CREATE TYPE "transaction_type" AS ENUM ('COMMISSION', 'WITHDRAWAL', 'BONUS', 'ADJUSTMENT');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                 WHERE t.typname = 'user_role' AND n.nspname = 'public') THEN
    CREATE TYPE "user_role" AS ENUM ('ADMIN', 'HR', 'MANAGER', 'AGENT');
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'approvals' AND column_name = 'status' AND data_type = 'text') THEN
    ALTER TABLE "approvals" ALTER COLUMN "status" DROP DEFAULT;
    ALTER TABLE "approvals" ALTER COLUMN "status" TYPE "approval_status" USING upper("status")::"approval_status";
    ALTER TABLE "approvals" ALTER COLUMN "status" SET DEFAULT 'PENDING';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'pipeline_leads' AND column_name = 'is_access_approved' AND data_type = 'text') THEN
    ALTER TABLE "pipeline_leads" ALTER COLUMN "is_access_approved" DROP DEFAULT;
    ALTER TABLE "pipeline_leads" ALTER COLUMN "is_access_approved" TYPE "approval_status" USING upper("is_access_approved")::"approval_status";
    ALTER TABLE "pipeline_leads" ALTER COLUMN "is_access_approved" SET DEFAULT 'PENDING';
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'transactions' AND column_name = 'type' AND data_type = 'text') THEN
    DROP VIEW IF EXISTS "wallet_transactions";
    ALTER TABLE "transactions" ALTER COLUMN "type" DROP DEFAULT;
    ALTER TABLE "transactions" ALTER COLUMN "type" TYPE "transaction_type" USING upper("type")::"transaction_type";
    ALTER TABLE "transactions" ALTER COLUMN "type" SET DEFAULT 'ADJUSTMENT';
    CREATE VIEW "wallet_transactions" AS SELECT * FROM "transactions";
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'enum-backed column conversion skipped: %', SQLERRM;
END
$enums$;
`),
      );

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
