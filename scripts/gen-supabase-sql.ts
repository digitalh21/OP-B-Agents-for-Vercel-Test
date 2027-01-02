/**
 * Regenerates supabase/migration.sql from src/db/bootstrap-sql.ts.
 *
 * The app self-applies BOOTSTRAP_SQL on first request (src/db/bootstrap.ts) and the
 * Admin "Sync Now" worker applies the same statements. This file keeps the manual
 * Supabase-dashboard path in lockstep with that single source of truth, so the SQL
 * you paste into the dashboard can never drift from what the app runs.
 *
 *   npx tsx scripts/gen-supabase-sql.ts
 *
 * Everything in BOOTSTRAP_SQL is idempotent (CREATE TABLE IF NOT EXISTS,
 * ADD COLUMN IF NOT EXISTS, ON CONFLICT DO NOTHING) and non-destructive — re-running
 * it against live data cannot drop or rewrite anything.
 */
import { writeFileSync } from "node:fs";
import { BOOTSTRAP_SQL } from "@/db/bootstrap-sql";

const header = `-- ============================================================================
-- Auto Growth Systems — complete one-shot live Supabase migration
-- ============================================================================
-- GENERATED from src/db/bootstrap-sql.ts by scripts/gen-supabase-sql.ts.
-- Do not hand-edit: change the DDL there and regenerate (npx tsx
-- scripts/gen-supabase-sql.ts). The Next.js app applies the same statements
-- automatically on boot (src/db/bootstrap.ts) and from Admin -> "Sync Now"
-- (/api/admin/sync-now -> /api/internal/pg/admin-sync-now).
--
-- Everything is idempotent and additive:
--   CREATE TABLE IF NOT EXISTS / ALTER TABLE ... ADD COLUMN IF NOT EXISTS /
--   CREATE INDEX IF NOT EXISTS / CREATE OR REPLACE VIEW|FUNCTION /
--   INSERT ... ON CONFLICT DO NOTHING / guarded DO blocks reading pg_catalog.
--   No DROP TABLE / DROP COLUMN / DROP TRIGGER anywhere — safe to re-run on a
--   live database, zero data loss.
--
-- Highlights covered below: the 18-column lead sheet, pipeline + research +
-- history, approvals/requests with queue numbering, broadcasts (templates,
-- schedules, drip steps, comments), notifications + receipts, tickets + messages,
-- commission/slabs/earnings, KYC + profile locks, org hierarchy, audit trails,
-- app_versions, database_connections, management_notes, ribbon_displays
-- (scheduled | running | paused | completed + multi-date + drip + 56 gradients)
-- and the system_settings defaults for digital_id_config, top_ribbon_config,
-- progress_bar_config and toast_style_config.
--
-- PostgREST's schema cache is reloaded by the final NOTIFY.
-- ============================================================================

`;
const footer = `
-- Reload PostgREST/Supaplan schema cache after the additive changes above.
NOTIFY pgrst, 'reload schema';
NOTIFY pgbouncer, 'reload';
`;
const body = BOOTSTRAP_SQL.replace(/\s+$/, "");
writeFileSync("supabase/migration.sql", header + body + ";\n" + footer, "utf8");
console.log(`supabase/migration.sql regenerated (${body.split("\n").length} lines, ${body.length} bytes)`);
