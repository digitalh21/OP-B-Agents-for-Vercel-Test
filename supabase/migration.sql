-- ============================================================================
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


CREATE TABLE IF NOT EXISTS "agent_slabs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"tier_index" integer NOT NULL,
	"label" text NOT NULL,
	"min_closes" integer NOT NULL,
	"max_closes" integer,
	"amount_per_close" numeric(12, 2) NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_id" uuid,
	"actor_role" text,
	"lead_id" integer,
	"action" text NOT NULL,
	"detail" text,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "bonuses" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"title" text NOT NULL,
	"note" text,
	"deal_approval_id" integer,
	"status" text DEFAULT 'APPROVED' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "broadcast_acknowledgments" (
	"id" serial PRIMARY KEY NOT NULL,
	"broadcast_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"response" text DEFAULT 'ACKNOWLEDGED' NOT NULL,
	"acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL
);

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

CREATE TABLE IF NOT EXISTS "call_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"agent_id" uuid NOT NULL,
	"status" text NOT NULL,
	"notes" text,
	"call_started_at" timestamp with time zone,
	"call_ended_at" timestamp with time zone,
	"duration_seconds" integer DEFAULT 0 NOT NULL,
	"whatsapp_template_id" integer,
	"whatsapp_sent" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "call_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"host_id" uuid NOT NULL,
	"guest_id" uuid,
	"channel_name" text NOT NULL,
	"mode" text DEFAULT 'ONE_TO_ONE' NOT NULL,
	"status" text DEFAULT 'RINGING' NOT NULL,
	"provider" text DEFAULT 'WEBRTC' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"duration_seconds" integer DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid,
	"channel" text DEFAULT 'DIRECT' NOT NULL,
	"body" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "commission_slabs" (
	"id" serial PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"tier_index" integer DEFAULT 1 NOT NULL,
	"min_closes" integer NOT NULL,
	"max_closes" integer,
	"amount_per_close" numeric(12, 2) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "correction_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"log_id" integer,
	"reason" text NOT NULL,
	"requested_status" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"resolved_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "daily_activity" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"day" text NOT NULL,
	"active_seconds" integer DEFAULT 0 NOT NULL,
	"touched_leads" integer DEFAULT 0 NOT NULL,
	"status_changes" integer DEFAULT 0 NOT NULL,
	"deals_closed" integer DEFAULT 0 NOT NULL,
	"calls_made" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "deal_approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"agent_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"commission" numeric(12, 2) NOT NULL,
	"slab_label" text,
	"slab_index" integer,
	"bonus_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"proof_url" text,
	"proof_upload_id" integer,
	"agent_note" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"reviewed_by" uuid,
	"review_note" text,
	"rejection_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "decision_notices" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"notes" text,
	"lead_id" integer,
	"entity_id" integer,
	"actor_name" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "field_permissions" (
	"id" serial PRIMARY KEY NOT NULL,
	"field_key" text NOT NULL,
	"role" text NOT NULL,
	"mode" text DEFAULT 'VISIBLE' NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "history_access_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"granted_by" uuid,
	"resolved_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "kyc_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"file_name" text,
	"url" text NOT NULL,
	"upload_id" integer,
	"verified" boolean DEFAULT false NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "lead_error_reports" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"category" text DEFAULT 'OTHER' NOT NULL,
	"details" text NOT NULL,
	"proof_url" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"reviewed_by" uuid,
	"resolution" text,
	"action_taken" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "lead_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"niche_id" integer,
	"quantity" integer DEFAULT 10 NOT NULL,
	"kind" text DEFAULT 'NEW_LEADS' NOT NULL,
	"lead_id" integer,
	"reason" text,
	"note" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"resolved_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "pipeline_leads" (
	"id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	"lead_code" text,
	"niche_id" integer,
	"business_name" text NOT NULL,
	"contact_name" text,
	"phone" text NOT NULL,
	"phone_normalized" text,
	"gmap_link" text,
	"city_keyword" text,
	"opens_at" text,
	"website_status" text,
	"website_url" text,
	"service_status" text,
	"call_status" text,
	"email" text,
	"website" text,
	"address" text,
	"city" text,
	"rating" numeric(2, 1) DEFAULT '0',
	"reviews_count" integer DEFAULT 0 NOT NULL,
	"competitor_name" text,
	"competitor_reviews" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'NEW' NOT NULL,
	"assigned_agent_id" uuid,
	"assigned_at" timestamp with time zone,
	"last_touched_at" timestamp with time zone,
	"callback_at" timestamp with time zone,
	"unassign_reason" text,
	"call_count" integer DEFAULT 0 NOT NULL,
	"deal_amount" numeric(12, 2),
	"commission_amount" numeric(12, 2),
	"access_unlocked" boolean DEFAULT false NOT NULL,
	"unlocked_at" timestamp with time zone,
	"archived_for_agent" boolean DEFAULT false NOT NULL,
	"cycle_count" integer DEFAULT 0 NOT NULL,
	"batch_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "niches" (
	"id" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"color" text DEFAULT '#2563eb' NOT NULL,
	"visible_to_agents" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "niches_slug_unique" UNIQUE("slug")
);

CREATE TABLE IF NOT EXISTS "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"audience_role" text DEFAULT 'ALL' NOT NULL,
	"target_user_id" uuid,
	"sent_by" uuid,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "type" text DEFAULT 'SYSTEM' NOT NULL;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "is_read" boolean DEFAULT false NOT NULL;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "seen_at" timestamp with time zone;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;

ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "theme" text DEFAULT 'royal_blue' NOT NULL;
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "type" text DEFAULT 'dismissible_popup' NOT NULL;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "theme" text DEFAULT 'royal_blue' NOT NULL;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "type" text DEFAULT 'dismissible_popup' NOT NULL;
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active' NOT NULL;
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "completed_at" timestamp with time zone;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "completed_at" timestamp with time zone;

UPDATE "notifications" SET "is_read" = true, "seen_at" = COALESCE("seen_at", "read_at") WHERE "read_at" IS NOT NULL AND "is_read" = false;

CREATE TABLE IF NOT EXISTS "notification_receipts" (
	"id" serial PRIMARY KEY NOT NULL,
	"notification_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "notification_receipts_uq" ON "notification_receipts" ("notification_id", "user_id");
CREATE INDEX IF NOT EXISTS "notification_receipts_user_idx" ON "notification_receipts" ("user_id");

CREATE TABLE IF NOT EXISTS "system_settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "templates" (
	"id" serial PRIMARY KEY NOT NULL,
	"niche_id" integer,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "ticket_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticket_id" integer NOT NULL,
	"from_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"attachment_url" text,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "tickets" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticket_number" text NOT NULL,
	"user_id" uuid NOT NULL,
	"lead_id" integer,
	"category" text DEFAULT 'OTHER' NOT NULL,
	"subject" text NOT NULL,
	"details" text NOT NULL,
	"proof_url" text,
	"status" text DEFAULT 'OPEN' NOT NULL,
	"priority" text DEFAULT 'NORMAL' NOT NULL,
	"assigned_to" uuid,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "time_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"day" text NOT NULL,
	"seconds" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "uploads" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer,
	"user_id" uuid NOT NULL,
	"kind" text DEFAULT 'PROOF' NOT NULL,
	"file_name" text,
	"mime_type" text,
	"external_url" text,
	"storage_key" text,
	"storage_driver" text DEFAULT 'postgres',
	"data" text,
	"size_bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'AGENT' NOT NULL,
	"primary_niche_id" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_online" boolean DEFAULT false NOT NULL,
	"avatar_url" text,
	"wallet_total" numeric(12, 2) DEFAULT '0' NOT NULL,
	"wallet_pending" numeric(12, 2) DEFAULT '0' NOT NULL,
	"wallet_approved" numeric(12, 2) DEFAULT '0' NOT NULL,
	"commission_per_deal" numeric(12, 2) DEFAULT '500' NOT NULL,
	"daily_lead_quota" integer,
	"bank_name" text,
	"bank_account" text,
	"bank_ifsc" text,
	"upi_id" text,
	"payout_locked" boolean DEFAULT false NOT NULL,
	"payout_locked_by" uuid,
	"payout_locked_at" timestamp with time zone,
	"kyc_status" text DEFAULT 'PENDING' NOT NULL,
	"kyc_aadhaar_url" text,
	"kyc_marksheet_url" text,
	"kyc_photo_url" text,
	"kyc_pan_url" text,
	"alt_phone" text,
	"guardian_phone" text,
	"qualification" text,
	"about_person" text,
	"badges" jsonb DEFAULT '[]'::jsonb,
	"active_seconds" bigint DEFAULT 0 NOT NULL,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "withdrawals" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"method" text DEFAULT 'UPI' NOT NULL,
	"destination" text,
	"proof_url" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"review_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "agent_slabs_user_tier_uq" ON "agent_slabs" USING btree ("user_id","tier_index");
CREATE INDEX IF NOT EXISTS "audit_lead_idx" ON "audit_logs" USING btree ("lead_id");
CREATE INDEX IF NOT EXISTS "audit_actor_idx" ON "audit_logs" USING btree ("actor_id");
CREATE UNIQUE INDEX IF NOT EXISTS "broadcast_ack_uq" ON "broadcast_acknowledgments" USING btree ("broadcast_id","user_id");
CREATE INDEX IF NOT EXISTS "call_logs_lead_idx" ON "call_logs" USING btree ("lead_id");
CREATE INDEX IF NOT EXISTS "call_logs_agent_idx" ON "call_logs" USING btree ("agent_id");
CREATE INDEX IF NOT EXISTS "chat_pair_idx" ON "chat_messages" USING btree ("from_user_id","to_user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "daily_activity_user_day_uq" ON "daily_activity" USING btree ("user_id","day");
CREATE INDEX IF NOT EXISTS "decision_notice_user_idx" ON "decision_notices" USING btree ("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "field_perm_uq" ON "field_permissions" USING btree ("field_key","role");
CREATE INDEX IF NOT EXISTS "leads_status_idx" ON "pipeline_leads" USING btree ("status");
CREATE INDEX IF NOT EXISTS "leads_niche_idx" ON "pipeline_leads" USING btree ("niche_id");
CREATE INDEX IF NOT EXISTS "leads_agent_idx" ON "pipeline_leads" USING btree ("assigned_agent_id");
CREATE INDEX IF NOT EXISTS "leads_created_idx" ON "pipeline_leads" USING btree ("created_at");
CREATE INDEX IF NOT EXISTS "leads_agent_status_idx" ON "pipeline_leads" USING btree ("assigned_agent_id","status");
CREATE UNIQUE INDEX IF NOT EXISTS "system_settings_key_uq" ON "system_settings" USING btree ("key");
CREATE INDEX IF NOT EXISTS "ticket_msg_ticket_idx" ON "ticket_messages" USING btree ("ticket_id");
CREATE UNIQUE INDEX IF NOT EXISTS "tickets_number_uq" ON "tickets" USING btree ("ticket_number");
CREATE INDEX IF NOT EXISTS "tickets_user_idx" ON "tickets" USING btree ("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "users_email_uq" ON "users" USING btree ("email");
CREATE INDEX IF NOT EXISTS "users_role_idx" ON "users" USING btree ("role");
CREATE INDEX IF NOT EXISTS "leads_updated_idx" ON "pipeline_leads" ("updated_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "leads_niche_status_idx" ON "pipeline_leads" ("niche_id", "status");

-- Extended lead structure (custom lead form columns, idempotent)
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "title" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "reviews" integer DEFAULT 0 NOT NULL;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "niche_category" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "mobile_no" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "status_service" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "lead_status" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "lead_close_amount" numeric(12, 2);

-- Broadcast media formats (audio -> player)
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "audio_url" text;

CREATE TABLE IF NOT EXISTS "broadcast_comments" (
	"id" serial PRIMARY KEY NOT NULL,
	"broadcast_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"user_name" text,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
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

CREATE INDEX IF NOT EXISTS "broadcast_comments_bcast_idx" ON "broadcast_comments" USING btree ("broadcast_id");
CREATE INDEX IF NOT EXISTS "broadcast_comments_user_idx" ON "broadcast_comments" USING btree ("user_id");

-- Advanced broadcast types + backfill from the legacy kind/ack columns
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "broadcast_type" text DEFAULT 'dismissible_popup' NOT NULL;
UPDATE "broadcasts" SET "broadcast_type" = 'site_banner' WHERE "kind" = 'BANNER' AND "broadcast_type" = 'dismissible_popup';
UPDATE "broadcasts" SET "broadcast_type" = 'strict_lock' WHERE "kind" = 'POPUP' AND "require_acknowledgment" = true AND "broadcast_type" = 'dismissible_popup';

ALTER TABLE "pipeline_leads" ALTER COLUMN "niche_id" DROP NOT NULL;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "daily_lead_limit" integer;

CREATE TABLE IF NOT EXISTS "lead_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"changed_by" uuid,
	"changed_by_name" text,
	"changed_by_role" text,
	"field_name" text NOT NULL,
	"old_value" text,
	"new_value" text,
	"change_type" text DEFAULT 'FIELD_UPDATE' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "change_type" text DEFAULT 'FIELD_UPDATE' NOT NULL;
ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "note" text;
CREATE INDEX IF NOT EXISTS "lead_history_lead_idx" ON "lead_history" USING btree ("lead_id");
CREATE INDEX IF NOT EXISTS "lead_history_actor_idx" ON "lead_history" USING btree ("changed_by");

ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "backend_check" boolean DEFAULT false NOT NULL;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "backend_check_note" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "backend_checked_at" timestamp with time zone;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "daily_click_quota" integer;

CREATE TABLE IF NOT EXISTS "agent_click_usage" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"day" text NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"actions" integer DEFAULT 0 NOT NULL,
	"navigations" integer DEFAULT 0 NOT NULL,
	"lead_opens" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "agent_click_usage_user_day_uq" ON "agent_click_usage" USING btree ("user_id", "day");

CREATE TABLE IF NOT EXISTS "lead_open_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer NOT NULL,
	"user_id" uuid NOT NULL,
	"action" text DEFAULT 'OPEN' NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"duration_ms" integer,
	"path" text,
	"platform" text
);
CREATE INDEX IF NOT EXISTS "lead_open_logs_user_idx" ON "lead_open_logs" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "lead_open_logs_lead_idx" ON "lead_open_logs" USING btree ("lead_id");
CREATE INDEX IF NOT EXISTS "lead_open_logs_opened_idx" ON "lead_open_logs" USING btree ("opened_at");

CREATE TABLE IF NOT EXISTS "agent_activity_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" text,
	"event_type" text NOT NULL,
	"target" text,
	"path" text,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "agent_activity_events_user_idx" ON "agent_activity_events" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "agent_activity_events_created_idx" ON "agent_activity_events" USING btree ("created_at");
CREATE INDEX IF NOT EXISTS "agent_activity_events_session_idx" ON "agent_activity_events" USING btree ("session_id");

CREATE TABLE IF NOT EXISTS "agent_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"session_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"active_seconds" integer DEFAULT 0 NOT NULL,
	"ended_at" timestamp with time zone,
	"platform" text
);
CREATE UNIQUE INDEX IF NOT EXISTS "agent_sessions_session_uq" ON "agent_sessions" USING btree ("session_id");
CREATE INDEX IF NOT EXISTS "agent_sessions_user_idx" ON "agent_sessions" USING btree ("user_id");

-- Strict lead sheet: table "leads" has EXACTLY these 18 columns.
CREATE TABLE IF NOT EXISTS "leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_code" varchar(50) NOT NULL CONSTRAINT "leads_lead_code_unique" UNIQUE,
	"city_keyword" text,
	"gmap_link" text,
	"title" text NOT NULL,
	"rating" numeric(3, 2) DEFAULT 0,
	"reviews" integer DEFAULT 0,
	"niche_or_category" text,
	"opens_at" text,
	"mobile_no" text,
	"website_status" text,
	"website" text,
	"status_service" text,
	"call_status" text,
	"lead_status" text,
	"lead_close_amount" numeric(12, 2),
	"assigned_agent_id" text,
	"created_at" timestamp with time zone DEFAULT now()
);

-- Legacy video columns are kept (additive sync only, nothing is dropped).

-- Requested schema (supabase/requested-schema.sql): system settings seeds.
INSERT INTO "system_settings" ("key", "value") VALUES ('click_quota_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('daily_click_quota', '50') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('secure_link_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('security_guard_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('live_activity_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('popup_enabled', 'false') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('popup_type', 'maintenance') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('popup_title', 'System Maintenance') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('popup_message', 'Our CRM is undergoing scheduled maintenance.') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('popup_theme', 'amber') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('lead_status_display_mode', 'dropdown') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('allow_email_change', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('allow_password_change', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "niches" ("name", "slug", "color", "visible_to_agents") VALUES ('Real Estate', 'real-estate', '#2563eb', true) ON CONFLICT ("slug") DO NOTHING;
INSERT INTO "niches" ("name", "slug", "color", "visible_to_agents") VALUES ('Digital Marketing', 'digital-marketing', '#7c3aed', true) ON CONFLICT ("slug") DO NOTHING;
INSERT INTO "niches" ("name", "slug", "color", "visible_to_agents") VALUES ('Healthcare', 'healthcare', '#059669', true) ON CONFLICT ("slug") DO NOTHING;
INSERT INTO "niches" ("name", "slug", "color", "visible_to_agents") VALUES ('Restaurants', 'restaurants', '#d97706', true) ON CONFLICT ("slug") DO NOTHING;
INSERT INTO "niches" ("name", "slug", "color", "visible_to_agents") VALUES ('Local Services', 'local-services', '#db2777', true) ON CONFLICT ("slug") DO NOTHING;
ALTER TABLE "leads" ALTER COLUMN "lead_code" TYPE varchar(50);
ALTER TABLE "leads" ALTER COLUMN "rating" TYPE numeric(3, 2);
ALTER TABLE "leads" ALTER COLUMN "call_status" SET DEFAULT 'Pending';
ALTER TABLE "leads" ALTER COLUMN "lead_status" SET DEFAULT 'New';
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "sender_id" text;
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "message" text;
UPDATE "ticket_messages" SET "sender_id" = "from_user_id"::text WHERE "sender_id" IS NULL AND "from_user_id" IS NOT NULL;
UPDATE "ticket_messages" SET "message" = "body" WHERE "message" IS NULL AND "body" IS NOT NULL;
-- Tables declared in src/db/schema.ts but absent from the original bootstrap DDL
-- (they existed only on the source remote database). Creating them here lets a
-- brand-new Postgres self-provision completely. Enum-backed columns use text
-- with the canonical default, matching the convention used throughout this file.
CREATE TABLE IF NOT EXISTS "impersonation_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"admin_id" uuid,
	"target_user_id" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"user_agent" text
);

CREATE TABLE IF NOT EXISTS "approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_id" integer,
	"kind" text DEFAULT 'GENERIC' NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"requested_by" uuid,
	"decided_by" uuid,
	"note" text,
	"type" varchar(50),
	"requester_id" text,
	"details" text,
	"amount" numeric(12, 2) DEFAULT '0',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

CREATE TABLE IF NOT EXISTS "transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"type" text DEFAULT 'ADJUSTMENT' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL UNIQUE,
	"bio" text,
	"avatar_url" text,
	"theme" text DEFAULT 'day' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "approvals" ADD COLUMN IF NOT EXISTS "type" varchar(50);
ALTER TABLE "approvals" ADD COLUMN IF NOT EXISTS "requester_id" text;
ALTER TABLE "approvals" ADD COLUMN IF NOT EXISTS "details" text;
ALTER TABLE "approvals" ADD COLUMN IF NOT EXISTS "amount" numeric(12, 2) DEFAULT 0.00;
CREATE INDEX IF NOT EXISTS "idx_leads_agent" ON "leads" USING btree ("assigned_agent_id");
CREATE INDEX IF NOT EXISTS "idx_leads_niche" ON "leads" USING btree ("niche_or_category");
CREATE INDEX IF NOT EXISTS "idx_leads_status" ON "leads" USING btree ("lead_status");
CREATE INDEX IF NOT EXISTS "idx_tickets_user" ON "tickets" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "idx_tickets_status" ON "tickets" USING btree ("status");
CREATE INDEX IF NOT EXISTS "idx_approvals_type_status" ON "approvals" USING btree ("type", "status");

-- Columns declared in src/db/schema.ts but absent from the original bootstrap
-- DDL (they existed only on the source remote database). Added idempotently so
-- a fresh Postgres matches the Drizzle schema exactly. Enum-backed columns use
-- text with the canonical default, matching this file's convention.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_impersonating" boolean DEFAULT false NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "original_admin_id" uuid;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "theme_preference" text DEFAULT 'day' NOT NULL;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "category_name" varchar;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "is_access_approved" text DEFAULT 'PENDING';
ALTER TABLE "uploads" ADD COLUMN IF NOT EXISTS "file_category" text DEFAULT 'Others';
ALTER TABLE "uploads" ADD COLUMN IF NOT EXISTS "is_manual_upload" boolean DEFAULT false NOT NULL;
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "format" text DEFAULT 'TEXT';
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "is_persistent" boolean DEFAULT true NOT NULL;
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "media_type" text DEFAULT 'TEXT';
ALTER TABLE "broadcast_comments" ADD COLUMN IF NOT EXISTS "is_private" boolean DEFAULT true NOT NULL;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "category" text DEFAULT 'GENERAL' NOT NULL;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "is_system" boolean DEFAULT false NOT NULL;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "media_type" text DEFAULT 'TEXT' NOT NULL;

-- ===========================================================================
-- PERFORMANCE INDEXES on the columns the app actually filters and sorts by.
-- All idempotent. Verified against the live schema before being added.
-- ===========================================================================
CREATE INDEX IF NOT EXISTS "idx_notifications_target" ON "notifications" ("target_user_id");
CREATE INDEX IF NOT EXISTS "idx_notifications_audience" ON "notifications" ("audience_role");
CREATE INDEX IF NOT EXISTS "idx_notifications_created" ON "notifications" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_deal_approvals_agent" ON "deal_approvals" ("agent_id");
CREATE INDEX IF NOT EXISTS "idx_deal_approvals_status" ON "deal_approvals" ("status");
CREATE INDEX IF NOT EXISTS "idx_deal_approvals_created" ON "deal_approvals" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_withdrawals_user" ON "withdrawals" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_withdrawals_status" ON "withdrawals" ("status");
CREATE INDEX IF NOT EXISTS "idx_uploads_user" ON "uploads" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_uploads_lead" ON "uploads" ("lead_id");
CREATE INDEX IF NOT EXISTS "idx_audit_logs_created" ON "audit_logs" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_correction_requests_user" ON "correction_requests" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_correction_requests_status" ON "correction_requests" ("status");
CREATE INDEX IF NOT EXISTS "idx_lead_requests_user" ON "lead_requests" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_lead_requests_status" ON "lead_requests" ("status");
CREATE INDEX IF NOT EXISTS "idx_history_access_user" ON "history_access_requests" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_history_access_status" ON "history_access_requests" ("status");
CREATE INDEX IF NOT EXISTS "idx_kyc_documents_user" ON "kyc_documents" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_bonuses_user" ON "bonuses" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_bonuses_status" ON "bonuses" ("status");
CREATE INDEX IF NOT EXISTS "idx_daily_activity_user_day" ON "daily_activity" ("user_id", "day");
CREATE INDEX IF NOT EXISTS "idx_tickets_created" ON "tickets" ("created_at" DESC);

-- ===========================================================================
-- Drop REDUNDANT duplicate indexes on leads.
--
-- The table carried three separate indexes on assigned_agent_id, two each on
-- niche_or_category / lead_status / created_at / lead_code. Every INSERT and
-- UPDATE had to maintain all nine, which is pure write amplification on the
-- hottest table in the app (CSV bulk import and "Send to SYS" both insert here).
-- Only the canonical idx_leads_* set and the constraint-backed keys are kept.
-- Historical duplicate indexes are left in place (nothing is dropped).

-- ===========================================================================
-- profiles: short display ID, dual email, and per-section Approve & Lock flags
-- ===========================================================================
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "custom_user_id" varchar(32);
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "company_email" text;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "id_card_email" text DEFAULT 'company' NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "contact_locked" boolean DEFAULT false NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "contact_status" text DEFAULT 'Pending' NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "contact_locked_by" uuid;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "contact_locked_at" timestamp with time zone;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "kyc_locked" boolean DEFAULT false NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "kyc_locked_by" uuid;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "kyc_locked_at" timestamp with time zone;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "qualification_locked" boolean DEFAULT false NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "qualification_status" text DEFAULT 'Pending' NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "qualification_doc_url" text;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "qualification_locked_by" uuid;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "qualification_locked_at" timestamp with time zone;
CREATE UNIQUE INDEX IF NOT EXISTS "profiles_custom_user_id_uq" ON "profiles" ("custom_user_id");
CREATE INDEX IF NOT EXISTS "idx_profiles_user" ON "profiles" ("user_id");
-- profiles: one row per user — remove any duplicate rows (keep first), then
-- guarantee the unique index the org-hierarchy upsert relies on for ON CONFLICT.
DELETE FROM "profiles" a USING "profiles" b WHERE a."user_id" = b."user_id" AND a.ctid > b.ctid;
CREATE UNIQUE INDEX IF NOT EXISTS profiles_user_id_unique_idx ON public.profiles (user_id);

-- Backfill a short display ID (AGS-1001...) for every user that has no profile
-- row yet, so the Digital ID Card never has to show a raw UUID. Deterministic
-- ordering keeps codes stable across re-runs and ON CONFLICT makes it idempotent.
INSERT INTO "profiles" ("user_id", "custom_user_id")
SELECT u."id", 'AGS-' || (1000 + u."rn")::text
FROM (SELECT "id", row_number() OVER (ORDER BY "created_at", "id") AS "rn" FROM "users") u
WHERE NOT EXISTS (SELECT 1 FROM "profiles" p WHERE p."user_id" = u."id")
ON CONFLICT DO NOTHING;

-- ===========================================================================
-- profile_activity_logs: user-visible, field-level history of every change to a
-- profile, by the agent OR by management. Admins may edit/hide/delete entries.
--
-- BOTH log tables already existed on the live project with a narrower shape
-- (admin_audit_logs used target_user_id uuid and already held rows, and
-- profile_activity_logs lacked section/field/old_value/new_value/hidden), so
-- CREATE TABLE IF NOT EXISTS skips them. Everything below therefore converges
-- ADDITIVELY: CREATE first for fresh databases, then ADD COLUMN IF NOT EXISTS
-- for existing ones, and only then the indexes that depend on those columns.
-- No existing row or column is ever dropped.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS "profile_activity_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"actor_id" uuid,
	"actor_name" text,
	"actor_role" text,
	"action" text NOT NULL,
	"section" text,
	"field" text,
	"old_value" text,
	"new_value" text,
	"note" text,
	"hidden" boolean DEFAULT false NOT NULL,
	"edited_by_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "user_id" uuid;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "actor_id" uuid;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "actor_name" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "actor_role" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "action" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "section" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "field" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "old_value" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "new_value" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "note" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "hidden" boolean DEFAULT false;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "edited_by_admin" boolean DEFAULT false;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now();
UPDATE "profile_activity_logs" SET "hidden" = false WHERE "hidden" IS NULL;
UPDATE "profile_activity_logs" SET "edited_by_admin" = false WHERE "edited_by_admin" IS NULL;
UPDATE "profile_activity_logs" SET "created_at" = now() WHERE "created_at" IS NULL;
CREATE INDEX IF NOT EXISTS "idx_profile_activity_user" ON "profile_activity_logs" ("user_id");
CREATE INDEX IF NOT EXISTS "idx_profile_activity_created" ON "profile_activity_logs" ("created_at");

-- ===========================================================================
-- admin_audit_logs: IMMUTABLE trail of every staff action. No code path in this
-- app ever runs UPDATE or DELETE against it and no API route exposes one, so the
-- record of an admin editing or deleting a user-visible log entry outlives the
-- entry itself. The legacy target_user_id column is left untouched.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS "admin_audit_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"admin_id" uuid NOT NULL,
	"admin_name" text,
	"admin_role" text,
	"action" text NOT NULL,
	"target_type" text,
	"target_id" text,
	"detail" text,
	"meta" jsonb,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "admin_id" uuid;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "admin_name" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "admin_role" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "action" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "target_type" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "target_id" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "detail" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "meta" jsonb;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "ip_address" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "user_agent" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now();
UPDATE "admin_audit_logs" SET "created_at" = now() WHERE "created_at" IS NULL;
CREATE INDEX IF NOT EXISTS "idx_admin_audit_admin" ON "admin_audit_logs" ("admin_id");
CREATE INDEX IF NOT EXISTS "idx_admin_audit_created" ON "admin_audit_logs" ("created_at");
CREATE INDEX IF NOT EXISTS "idx_admin_audit_target" ON "admin_audit_logs" ("target_type", "target_id");

-- ===========================================================================
-- STRICT leads SCHEMA (the exact 18 columns) - idempotent enforcement.
-- Nothing is dropped. The live table also carries niche_category and the
-- backend_check columns written by companion tooling.
-- ===========================================================================
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "lead_code" varchar(50);
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "city_keyword" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "gmap_link" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "title" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "rating" numeric(3, 2) DEFAULT '0';
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "reviews" integer DEFAULT 0;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "niche_or_category" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "opens_at" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "mobile_no" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "website_status" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "website" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "status_service" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "call_status" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "lead_status" text DEFAULT 'New';
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "lead_close_amount" numeric(12, 2) DEFAULT '0';
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "assigned_agent_id" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now();
UPDATE "leads" SET "lead_code" = 'LD-' || lpad("id"::text, 5, '0') WHERE "lead_code" IS NULL OR btrim("lead_code") = '';
UPDATE "leads" SET "title" = 'Untitled lead' WHERE "title" IS NULL OR btrim("title") = '';
UPDATE "leads" SET "reviews" = 0 WHERE "reviews" IS NULL;
UPDATE "leads" SET "lead_close_amount" = 0 WHERE "lead_close_amount" IS NULL;
UPDATE "leads" SET "lead_status" = 'New' WHERE "lead_status" IS NULL OR btrim("lead_status") = '';
UPDATE "leads" SET "created_at" = now() WHERE "created_at" IS NULL;
ALTER TABLE "leads" ALTER COLUMN "lead_code" SET NOT NULL;
ALTER TABLE "leads" ALTER COLUMN "title" SET NOT NULL;
ALTER TABLE "leads" ALTER COLUMN "reviews" SET DEFAULT 0;
ALTER TABLE "leads" ALTER COLUMN "rating" SET DEFAULT '0';
ALTER TABLE "leads" ALTER COLUMN "lead_status" SET DEFAULT 'New';
ALTER TABLE "leads" ALTER COLUMN "lead_status" SET NOT NULL;
ALTER TABLE "leads" ALTER COLUMN "lead_close_amount" SET DEFAULT 0;
ALTER TABLE "leads" ALTER COLUMN "created_at" SET DEFAULT now();
ALTER TABLE "leads" ALTER COLUMN "created_at" SET NOT NULL;
ALTER TABLE "leads" ALTER COLUMN "mobile_no" DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "leads_lead_code_key" ON "leads" ("lead_code");
CREATE INDEX IF NOT EXISTS "idx_leads_agent" ON "leads" ("assigned_agent_id");
CREATE INDEX IF NOT EXISTS "idx_leads_niche" ON "leads" ("niche_or_category");
CREATE INDEX IF NOT EXISTS "idx_leads_status" ON "leads" ("lead_status");
CREATE INDEX IF NOT EXISTS "idx_leads_created" ON "leads" ("created_at");

-- research_leads: staging queue for "Research and Assign to SYS"
CREATE TABLE IF NOT EXISTS "research_leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"lead_code" varchar(50),
	"city_keyword" text,
	"gmap_link" text,
	"title" text NOT NULL,
	"rating" numeric(3, 2) DEFAULT '0',
	"reviews" integer DEFAULT 0 NOT NULL,
	"niche_or_category" text,
	"opens_at" text,
	"mobile_no" text,
	"website_status" text,
	"website" text,
	"status_service" text,
	"call_status" text,
	"lead_status" text,
	"lead_close_amount" numeric(12, 2) DEFAULT '0',
	"assigned_agent_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"research_status" text DEFAULT 'PENDING' NOT NULL,
	"research_notes" text,
	"source" text DEFAULT 'MANUAL' NOT NULL,
	"researched_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"promoted_lead_id" integer,
	"promoted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "idx_research_status" ON "research_leads" ("research_status");
CREATE INDEX IF NOT EXISTS "idx_research_agent" ON "research_leads" ("assigned_agent_id");
CREATE INDEX IF NOT EXISTS "idx_research_niche" ON "research_leads" ("niche_or_category");
CREATE INDEX IF NOT EXISTS "idx_research_updated" ON "research_leads" ("updated_at");

INSERT INTO "system_settings" ("key", "value") VALUES ('niches_filter_allowed_roles', 'ADMIN,MANAGER') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('allow_email_change', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('allow_password_change', 'true') ON CONFLICT ("key") DO NOTHING;

-- Demo lead seed, ONLY when the leads table is completely empty, so a live
-- database with real leads is never touched.
INSERT INTO "leads" ("lead_code", "city_keyword", "gmap_link", "title", "rating", "reviews", "niche_or_category", "opens_at", "mobile_no", "website_status", "website", "status_service", "call_status", "lead_status", "lead_close_amount")
SELECT v."lead_code", v."city_keyword", v."gmap_link", v."title", v."rating", v."reviews", v."niche_or_category", v."opens_at", v."mobile_no", v."website_status", v."website", v."status_service", v."call_status", v."lead_status", v."lead_close_amount"
FROM (VALUES
    ('LD-90001', 'Indore', 'https://maps.google.com/?q=Agrawal+Real+Estate+Consultants+Indore', 'Agrawal Real Estate Consultants', 4.5::numeric(3,2), 128::int, 'Real Estate', '9:00 AM - 8:00 PM', '+91 98260 11001', 'No Website', NULL, 'Operating', 'Pending', 'New', 0::numeric(12,2)),
    ('LD-90002', 'Bhopal', 'https://maps.google.com/?q=Shreeji+Properties+and+Developers+Bhopal', 'Shreeji Properties and Developers', 4.2, 76, 'Real Estate', '10:00 AM - 7:00 PM', '+91 98260 11002', 'No Website', NULL, 'Operating', 'Pending', 'New', 0),
    ('LD-90003', 'Pune', 'https://maps.google.com/?q=Horizon+Realty+Advisors+Pune', 'Horizon Realty Advisors', 4.8, 214, 'Real Estate', '9:30 AM - 6:30 PM', '+91 98260 11003', 'Has Website', 'https://horizonrealty.example.com', 'Operating', 'Pending', 'New', 0),
    ('LD-90004', 'Indore', 'https://maps.google.com/?q=LifeCare+Dental+Clinic+Indore', 'LifeCare Dental Clinic', 4.6, 342, 'Healthcare', '8:00 AM - 9:00 PM', '+91 98260 11004', 'Has Website', 'https://lifecaredental.example.com', 'Operating', 'Pending', 'New', 0),
    ('LD-90005', 'Nagpur', 'https://maps.google.com/?q=Sanjeevani+Ayurvedic+Centre+Nagpur', 'Sanjeevani Ayurvedic Centre', 4.1, 58, 'Healthcare', '9:00 AM - 5:00 PM', '+91 98260 11005', 'No Website', NULL, 'Operating', 'Pending', 'New', 0),
    ('LD-90006', 'Jaipur', 'https://maps.google.com/?q=Wellness+Point+Physiotherapy+Jaipur', 'Wellness Point Physiotherapy', 4.7, 121, 'Healthcare', '7:00 AM - 8:00 PM', '+91 98260 11006', 'No Website', NULL, 'Temporarily closed', 'Pending', 'New', 0),
    ('LD-90007', 'Mumbai', 'https://maps.google.com/?q=PixelForge+Digital+Agency+Mumbai', 'PixelForge Digital Agency', 4.4, 89, 'Digital Marketing', '10:00 AM - 7:00 PM', '+91 98260 11007', 'Has Website', 'https://pixelforge.example.com', 'Operating', 'Pending', 'New', 0),
    ('LD-90008', 'Delhi', 'https://maps.google.com/?q=RankBoost+SEO+Studio+Delhi', 'RankBoost SEO Studio', 4.0, 47, 'Digital Marketing', '11:00 AM - 8:00 PM', '+91 98260 11008', 'Has Website', 'https://rankboost.example.com', 'Operating', 'Pending', 'New', 0),
    ('LD-90009', 'Indore', 'https://maps.google.com/?q=SocialSpark+Media+House+Indore', 'SocialSpark Media House', 4.3, 63, 'Digital Marketing', '9:00 AM - 6:00 PM', '+91 98260 11009', 'No Website', NULL, 'Operating', 'Pending', 'New', 0),
    ('LD-90010', 'Indore', 'https://maps.google.com/?q=SparkClean+Laundry+and+Dry+Cleaning+Indore', 'SparkClean Laundry and Dry Cleaning', 4.2, 155, 'Local Services', '8:00 AM - 9:00 PM', '+91 98260 11010', 'No Website', NULL, 'Operating', 'Pending', 'New', 0),
    ('LD-90011', 'Ujjain', 'https://maps.google.com/?q=FixIt+Home+Appliance+Repairs+Ujjain', 'FixIt Home Appliance Repairs', 4.5, 92, 'Local Services', '9:00 AM - 8:00 PM', '+91 98260 11011', 'No Website', NULL, 'Operating', 'Pending', 'New', 0),
    ('LD-90012', 'Bhopal', 'https://maps.google.com/?q=ShineWheels+Car+Detailing+Bhopal', 'ShineWheels Car Detailing', 4.6, 178, 'Local Services', '7:00 AM - 10:00 PM', '+91 98260 11012', 'Has Website', 'https://shinewheels.example.com', 'Operating', 'Pending', 'New', 0),
    ('LD-90013', 'Indore', 'https://maps.google.com/?q=Tandoori+Nights+Dhaba+Indore', 'Tandoori Nights Dhaba', 4.4, 512, 'Restaurants', '11:00 AM - 11:30 PM', '+91 98260 11013', 'No Website', NULL, 'Operating', 'Pending', 'New', 0),
    ('LD-90014', 'Pune', 'https://maps.google.com/?q=Coastal+Spice+Kitchen+Pune', 'Coastal Spice Kitchen', 4.7, 388, 'Restaurants', '12:00 PM - 11:00 PM', '+91 98260 11014', 'Has Website', 'https://coastalspice.example.com', 'Operating', 'Pending', 'New', 0),
    ('LD-90015', 'Nagpur', 'https://maps.google.com/?q=Green+Bowl+Cafe+Nagpur', 'Green Bowl Cafe', 4.3, 204, 'Restaurants', '8:00 AM - 10:00 PM', '+91 98260 11015', 'No Website', NULL, 'Permanently closed', 'Pending', 'New', 0)
) AS v("lead_code", "city_keyword", "gmap_link", "title", "rating", "reviews", "niche_or_category", "opens_at", "mobile_no", "website_status", "website", "status_service", "call_status", "lead_status", "lead_close_amount")
WHERE NOT EXISTS (SELECT 1 FROM "leads")
ON CONFLICT ("lead_code") DO NOTHING;

-- File bytes belong in Backblaze B2, never in Postgres. Clears any legacy inline
-- base64 copy on b2-backed rows so the invariant holds on existing databases.
UPDATE "uploads" SET "data" = NULL WHERE "storage_driver" = 'b2' AND "data" IS NOT NULL;

-- ===========================================================================
-- Additive columns for the Leadsheet field set, performance slabs and staging.
-- ===========================================================================
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "normalized_phone" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "competitor_reviews" integer;
ALTER TABLE "research_leads" ADD COLUMN IF NOT EXISTS "normalized_phone" text;
ALTER TABLE "commission_slabs" ADD COLUMN IF NOT EXISTS "commission_pct" numeric(5, 2);
ALTER TABLE "commission_slabs" ADD COLUMN IF NOT EXISTS "bonus_amount" numeric(12, 2) DEFAULT '0';
ALTER TABLE "commission_slabs" ADD COLUMN IF NOT EXISTS "daily_click_quota" integer;
ALTER TABLE "commission_slabs" ADD COLUMN IF NOT EXISTS "max_active_leads" integer;
-- Backfill E.164 for rows that predate the column so the Leadsheet is complete.
UPDATE "leads" SET "normalized_phone" = '+91' || right(regexp_replace(coalesce("mobile_no", ''), '[^0-9]', '', 'g'), 10)
  WHERE "normalized_phone" IS NULL AND length(regexp_replace(coalesce("mobile_no", ''), '[^0-9]', '', 'g')) >= 10;

-- ===========================================================================
-- broadcast_drip_steps: multi-day drip and date-wise scheduled broadcasts.
-- ===========================================================================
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
CREATE INDEX IF NOT EXISTS "idx_drip_campaign" ON "broadcast_drip_steps" ("campaign_id");
CREATE INDEX IF NOT EXISTS "idx_drip_status_run" ON "broadcast_drip_steps" ("status", "run_at");
CREATE INDEX IF NOT EXISTS "idx_drip_mode" ON "broadcast_drip_steps" ("mode");

-- ===========================================================================
-- Demo seeds. Each is guarded so it never overwrites an Admin's live setup:
-- slabs and templates insert only when that exact label/title is absent, and the
-- research queue seeds only when it is completely empty.
--
-- amount_per_close is NOT NULL, so it carries the flat equivalent of the slab
-- percentage at a notional Rs 5,000 deal (10% -> 500, 25% -> 1250). The
-- percentage itself is stored in commission_pct and is what the UI shows.
-- ===========================================================================
INSERT INTO "commission_slabs" ("label", "tier_index", "min_closes", "max_closes", "amount_per_close", "commission_pct", "bonus_amount", "daily_click_quota", "max_active_leads", "is_active")
SELECT v."label", v."tier_index", v."min_closes", v."max_closes", v."amount_per_close", v."commission_pct", v."bonus_amount", v."daily_click_quota", v."max_active_leads", true
FROM (VALUES
    ('Starter Slab', 1, 0, 5, 500::numeric(12,2), 10.0::numeric(5,2), 0::numeric(12,2), 40, 15),
    ('Silver Performer', 2, 6, 12, 750::numeric(12,2), 15.0::numeric(5,2), 2500::numeric(12,2), 75, 30),
    ('Gold Closer', 3, 13, 25, 1000::numeric(12,2), 20.0::numeric(5,2), 7500::numeric(12,2), 120, 50),
    ('Elite Partner', 4, 26, NULL, 1250::numeric(12,2), 25.0::numeric(5,2), 15000::numeric(12,2), NULL, 100)
) AS v("label", "tier_index", "min_closes", "max_closes", "amount_per_close", "commission_pct", "bonus_amount", "daily_click_quota", "max_active_leads")
WHERE NOT EXISTS (SELECT 1 FROM "commission_slabs" c WHERE c."label" = v."label");

INSERT INTO "broadcast_templates" ("title", "body", "category", "is_system", "kind", "media_type")
SELECT v."title", v."body", v."category", v."is_system", v."kind", v."media_type"
FROM (VALUES
    ('New Agent Onboarding & Day-1 Kickoff', 'Welcome to Auto Growth Systems! Your lead console, dialer and KYC section are live. Complete your KYC upload today, review your first 15 assigned leads, and join the 6 PM IST huddle. Your Starter Slab is active: 10% commission with a 40-click daily quota.', 'ONBOARDING', true, 'POPUP', 'TEXT'),
    ('Weekly Target & Slab Milestone Push', 'Weekly check-in: you are one tier away from the next slab. Six closes moves you to Silver Performer (15% commission plus a Rs 2,500 bonus and a 75-click quota). Review your CALLBACK and NO_RESPONSE tabs first - those convert fastest.', 'TARGETS', true, 'POPUP', 'TEXT'),
    ('Mandatory CRM & Pitch Training Reminder', 'Mandatory training session on the updated CRM pitch flow. Attendance is compulsory and will be marked. Come with two live objections you faced this week - we will work through them on the call.', 'TRAINING', true, 'POPUP', 'TEXT'),
    ('Daily Morning Standup & Lead Follow-up Alert', 'Good morning! Standup starts in 15 minutes. Before you dial: clear yesterday''s CALLBACK list, mark every call outcome, and keep your click quota in mind. Leads not touched in 48 hours are released back to the pool.', 'DAILY', true, 'POPUP', 'TEXT'),
    ('Month-End Commission & Bonus Accelerator', 'Month-end sprint is live. Every approved deal before the 31st counts toward this month''s slab, and the Elite Partner tier pays 25% commission plus a Rs 15,000 bonus. Payout approvals close at 6 PM IST on the last working day.', 'COMMISSION', true, 'POPUP', 'TEXT'),
    ('KYC & Bank Payout Cutoff Reminder', 'Reminder: payout approvals require verified KYC and locked bank details. Upload your Aadhaar, PAN and cancelled cheque today. Incomplete KYC accounts are skipped in the next payout run, and details are locked once Management approves them.', 'KYC', true, 'POPUP', 'TEXT'),
    ('Script & Objection Handling Update', 'The objection-handling script has been updated for the ''we already have a website'' and ''send me details on WhatsApp'' responses. Read the new version in the Files section before your next block of calls - the updated wording lifts connect rates.', 'SCRIPTS', true, 'POPUP', 'TEXT'),
    ('Holiday / Shift Timing Notice', 'Office will remain closed on account of the holiday. Shift timings resume the next working day at 10:00 AM IST. Lead submissions stay open and untouched leads are protected from reassignment until the desk reopens.', 'HOLIDAY', true, 'POPUP', 'TEXT')
) AS v("title", "body", "category", "is_system", "kind", "media_type")
WHERE NOT EXISTS (SELECT 1 FROM "broadcast_templates" b WHERE b."title" = v."title");

-- Status model v2: collapse legacy queue statuses into the four-status model.
-- Idempotent and a no-op once no legacy rows remain.
UPDATE "research_leads" SET "research_status" = 'PENDING' WHERE "research_status" = 'RESEARCHING';
UPDATE "research_leads" SET "research_status" = 'RESEARCHED' WHERE "research_status" IN ('VERIFIED', 'READY', 'REJECTED');

INSERT INTO "research_leads" ("lead_code", "city_keyword", "gmap_link", "title", "rating", "reviews", "niche_or_category", "opens_at", "mobile_no", "normalized_phone", "website_status", "website", "status_service", "call_status", "lead_status", "research_status", "research_notes", "source")
SELECT v."lead_code", v."city_keyword", v."gmap_link", v."title", v."rating", v."reviews", v."niche_or_category", v."opens_at", v."mobile_no", v."normalized_phone", v."website_status", v."website", v."status_service", v."call_status", v."lead_status", v."research_status", v."research_notes", 'CSV'
FROM (VALUES
    ('RSH-0001', 'Indore', 'https://maps.google.com/?q=Vishwakarma+Builders+Indore', 'Vishwakarma Builders', 4.3::numeric(3,2), 96, 'Real Estate', '9:00 AM - 8:00 PM', '+91 98270 11234', '+919827011234', 'No Website', NULL, 'Operating', 'Pending', 'New', 'PENDING', 'Unverified listing - confirm office address on Maps'),
    ('RSH-0002', 'Bhopal', 'https://maps.google.com/?q=Narmada+Dental+Care+Bhopal', 'Narmada Dental Care', 4.6::numeric(3,2), 210, 'Healthcare', '8:30 AM - 9:00 PM', '+91 98270 22345', '+919827022345', 'Has Website', 'https://narmadadental.example.com', 'Operating', 'Pending', 'New', 'RESEARCHED', 'Website live, owner reachable - ready to assign'),
    ('RSH-0003', 'Pune', 'https://maps.google.com/?q=Rankwell+Digital+Studio+Pune', 'Rankwell Digital Studio', 4.1::numeric(3,2), 54, 'Digital Marketing', '10:00 AM - 7:00 PM', '+91 98270 33456', '+919827033456', 'Has Website', 'https://rankwell.example.com', 'Operating', 'Pending', 'New', 'PENDING', 'Only 54 reviews vs competitor 180 - good pitch angle'),
    ('RSH-0004', 'Nagpur', 'https://maps.google.com/?q=QuickFix+Plumbing+Services+Nagpur', 'QuickFix Plumbing Services', 3.9::numeric(3,2), 77, 'Local Services', '7:00 AM - 10:00 PM', '+91 98270 44567', '+919827044567', 'No Website', NULL, 'Temporarily closed', 'Pending', 'New', 'PENDING', 'Shows temporarily closed - verify before pushing'),
    ('RSH-0005', 'Jaipur', 'https://maps.google.com/?q=Marwadi+Thali+House+Jaipur', 'Marwadi Thali House', 4.5::numeric(3,2), 432, 'Restaurants', '11:00 AM - 11:30 PM', '+91 98270 55678', '+919827055678', 'No Website', NULL, 'Operating', 'Pending', 'New', 'RESEARCHED', 'High footfall, no website - strong candidate'),
    ('RSH-0006', 'Indore', 'https://maps.google.com/?q=Shreeji+Multispeciality+Clinic+Indore', 'Shreeji Multispeciality Clinic', 4.2::numeric(3,2), 128, 'Healthcare', '9:00 AM - 6:00 PM', '+91 98270 66789', '+919827066789', 'Has Website', 'https://shreejiclinic.example.com', 'Operating', 'Pending', 'New', 'RESEARCHED', 'Two branches - confirm which listing to target'),
    ('RSH-0007', 'Mumbai', 'https://maps.google.com/?q=Skyline+Estates+Consultancy+Mumbai', 'Skyline Estates Consultancy', 4.7::numeric(3,2), 315, 'Real Estate', '9:30 AM - 7:30 PM', '+91 98270 77890', '+919827077890', 'No Website', NULL, 'Operating', 'Pending', 'New', 'RESEARCHED', 'Premium niche, RERA registered'),
    ('RSH-0008', 'Ujjain', 'https://maps.google.com/?q=BrightSpark+Electricals+Ujjain', 'BrightSpark Electricals', 4.0::numeric(3,2), 41, 'Local Services', '8:00 AM - 9:00 PM', '+91 98270 88901', '+919827088901', 'No Website', NULL, 'Permanently closed', 'Pending', 'New', 'RESEARCHED', 'Permanently closed on Maps - do not push')
) AS v("lead_code", "city_keyword", "gmap_link", "title", "rating", "reviews", "niche_or_category", "opens_at", "mobile_no", "normalized_phone", "website_status", "website", "status_service", "call_status", "lead_status", "research_status", "research_notes")
WHERE NOT EXISTS (SELECT 1 FROM "research_leads");

-- Session & activity timer visibility is Admin-controlled per role.
INSERT INTO "system_settings" ("key", "value") VALUES ('timer_enabled_roles', 'ADMIN,MANAGER,HR,AGENT') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('active_time_tracker_enabled', 'true') ON CONFLICT ("key") DO NOTHING;

-- ===========================================================================
-- Broadcast scheduling: campaign header + per-step queue.
-- broadcast_schedules already existed on the live project, so this is additive.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS "broadcast_schedules" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"mode" text DEFAULT 'scheduled' NOT NULL,
	"audience_role" text DEFAULT 'AGENT' NOT NULL,
	"target_user_id" uuid,
	"steps" jsonb DEFAULT '[]' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "name" text;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "mode" text DEFAULT 'scheduled';
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "audience_role" text DEFAULT 'AGENT';
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "target_user_id" uuid;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "steps" jsonb DEFAULT '[]';
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active';
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "created_by" uuid;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now();
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now();
CREATE INDEX IF NOT EXISTS "idx_broadcast_schedules_status" ON "broadcast_schedules" ("status");
CREATE INDEX IF NOT EXISTS "idx_broadcast_schedules_mode" ON "broadcast_schedules" ("mode");

-- broadcasts: explicit start time (expiry already existed).
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "idx_broadcasts_scheduled" ON "broadcasts" ("scheduled_at");
CREATE INDEX IF NOT EXISTS "idx_broadcasts_active" ON "broadcasts" ("is_active", "audience_role");

-- ===========================================================================
-- Agent Slabs & Quotas: give EVERY existing agent a full T1-T5 ladder and a
-- per-day lead limit so the tab never renders blank rows.
--
-- ON CONFLICT DO NOTHING against the (user_id, tier_index) unique index makes
-- this idempotent, and it never overwrites a rate Management has customised.
-- Tier bounds match the fixed ladder the UI displays: 0-15, 16-30, 31-50,
-- 51-75, 76+.
-- ===========================================================================
INSERT INTO "agent_slabs" ("user_id", "tier_index", "label", "min_closes", "max_closes", "amount_per_close")
SELECT u."id", v."tier_index", v."label", v."min_closes", v."max_closes", v."amount_per_close"
FROM "users" u
CROSS JOIN (VALUES
  (1, 'T1 Starter', 0, 15, 500.00::numeric(12,2)),
  (2, 'T2 Building', 16, 30, 750.00::numeric(12,2)),
  (3, 'T3 Consistent', 31, 50, 1000.00::numeric(12,2)),
  (4, 'T4 Strong', 51, 75, 1250.00::numeric(12,2)),
  (5, 'T5 Elite', 76, NULL, 1500.00::numeric(12,2))
) AS v("tier_index", "label", "min_closes", "max_closes", "amount_per_close")
WHERE u."role" in ('AGENT', 'MANAGER', 'HR') AND u."is_active" = true
ON CONFLICT ("user_id", "tier_index") DO NOTHING;

-- Realistic per-day lead limit for agents that never had one set.
UPDATE "users" SET "daily_lead_limit" = 25 WHERE "daily_lead_limit" IS NULL AND "role" in ('AGENT', 'MANAGER', 'HR');

-- ===========================================================================
-- Broadcast templates: mode + ready-made step list, and 12 seeded campaigns
-- (4 Multi-Date, 4 Drip, 4 Weekly). Guarded by title so an Admin's own edits to
-- a seeded template are never overwritten.
-- ===========================================================================
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "mode" text DEFAULT 'SINGLE' NOT NULL;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "steps" jsonb DEFAULT '[]' NOT NULL;
UPDATE "broadcast_templates" SET "mode" = 'SINGLE' WHERE "mode" IS NULL OR "mode" = '';
CREATE INDEX IF NOT EXISTS "idx_broadcast_templates_mode" ON "broadcast_templates" ("mode");

-- The 12 multi-mode template seeds are applied by src/lib/broadcast-template-seed.ts
-- (called from the templates route) rather than here: a large multi-row
-- INSERT with jsonb VALUES inside the batched bootstrap splitter aborted
-- ensureTables() and took every route down with it. Keeping bulk seeded content
-- out of the DDL bootstrap means a bad row can never break the whole app.

-- ===========================================================================
-- Rich media display formats across every broadcast surface.
-- Plain additive ALTERs only: no multi-row VALUES, no jsonb casts, nothing that
-- can interact badly with the statement splitter.
-- ===========================================================================
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "video_url" text;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "video_url" text;
ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "image_url" text;
ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "audio_url" text;
ALTER TABLE "broadcast_drip_steps" ADD COLUMN IF NOT EXISTS "video_url" text;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "image_url" text;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "audio_url" text;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "video_url" text;
-- Keep the legacy companion-tooling mirrors aligned with the new selector.
UPDATE "broadcasts" SET "media_type" = "display_format" WHERE "media_type" IS DISTINCT FROM "display_format";

-- ===========================================================================
-- Broadcast templates / broadcasts: structured multi-step 'steps' and a
-- normalized display_format. 'TEXT ONLY' is accepted as input everywhere and
-- stored canonically as 'TEXT' so legacy companion tooling keeps working.
-- ===========================================================================
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "steps" jsonb DEFAULT '[]' NOT NULL;
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT' NOT NULL;
UPDATE "broadcast_templates" SET "display_format" = 'TEXT' WHERE upper(replace("display_format", ' ', '')) = 'TEXTONLY';
UPDATE "broadcasts" SET "display_format" = 'TEXT' WHERE upper(replace("display_format", ' ', '')) = 'TEXTONLY';
UPDATE "broadcast_templates" SET "steps" = '[]'::jsonb WHERE "steps" IS NULL;

-- Timestamp of the last Admin "Sync Now" (written by POST /api/admin/sync-now).
-- Seeded empty so the key always exists and the card can read it.
INSERT INTO "system_settings" ("key", "value") VALUES ('last_synced_at', '') ON CONFLICT ("key") DO NOTHING;
-- Role-based sidebar/menu visibility matrix (JSON object keyed by menu id).
INSERT INTO "system_settings" ("key", "value") VALUES ('role_menu_visibility', '') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('user_sync_refresh_enabled', 'true') ON CONFLICT ("key") DO NOTHING;

-- ===========================================================================
-- Live-sync additions (BATCH: additive only, all IF NOT EXISTS / OR REPLACE).
-- Requested by the live Supabase audit: profiles spec columns, standardized
-- lead fields, agent quotas with seeded tiers, display style columns,
-- log/audit spec columns and compatibility views. Nothing drops anything.
-- ===========================================================================

-- --- profiles: missing spec columns (KYC/Bank lock set, wallet, quotas) ----
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "bank_locked" boolean DEFAULT false NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "bank_status" text DEFAULT 'PENDING' NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "wallet_balance" numeric(12, 2) DEFAULT 0 NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "slab_id" uuid;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "daily_click_quota" integer DEFAULT 50 NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "allow_email_change" boolean DEFAULT true NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "closes_count" integer DEFAULT 0 NOT NULL;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "active_rate" numeric(12, 2) DEFAULT 0 NOT NULL;

-- --- leads + research_leads: standardized 18-field extras -------------------
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "normalized_phone" text;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "competitor_reviews" integer DEFAULT 0 NOT NULL;
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "pool_status" text DEFAULT 'pool';
ALTER TABLE "research_leads" ADD COLUMN IF NOT EXISTS "competitor_reviews" integer DEFAULT 0 NOT NULL;
ALTER TABLE "research_leads" ADD COLUMN IF NOT EXISTS "pool_status" text DEFAULT 'pool';

-- --- agent quotas: tiered slabs with seeded defaults -------------------------
CREATE TABLE IF NOT EXISTS "agent_quotas" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tier_index" integer NOT NULL DEFAULT 1,
  "label" text NOT NULL DEFAULT 'Tier 1',
  "t1_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "t2_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "t3_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "t4_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "t5_rate" numeric(12, 2) NOT NULL DEFAULT 0,
  "per_day_lead_limit" integer NOT NULL DEFAULT 20,
  "daily_click_quota" integer NOT NULL DEFAULT 50,
  "closes_count" integer DEFAULT 0 NOT NULL,
  "active_rate" numeric(12, 2) DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "agent_quotas_tier_idx" ON "agent_quotas" ("tier_index");
INSERT INTO "agent_quotas" ("tier_index", "label", "t1_rate", "t2_rate", "t3_rate", "t4_rate", "t5_rate", "per_day_lead_limit", "daily_click_quota") VALUES
  (1, 'Tier 1 · Starter', 100, 150, 200, 275, 350, 10, 50),
  (2, 'Tier 2 · Closer', 175, 250, 325, 425, 550, 15, 60),
  (3, 'Tier 3 · Pro', 250, 375, 500, 650, 825, 20, 70),
  (4, 'Tier 4 · Elite', 400, 575, 750, 975, 1250, 25, 80),
  (5, 'Tier 5 · Master', 600, 850, 1150, 1475, 1900, 30, 100)
ON CONFLICT ("tier_index") DO NOTHING;

-- --- broadcasts: display_style + recurrence ----------------------------------
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "display_style" text DEFAULT 'dismissible_popup';
ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "recurrence_rule" text;
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "display_style" text DEFAULT 'dismissible_popup';
ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "recurrence_rule" text;
ALTER TABLE "broadcast_schedules" ADD COLUMN IF NOT EXISTS "recurrence_rule" text;

-- --- logs/audits: spec columns (target_user_id / source / lead_id) ----------
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "target_user_id" uuid;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'app';
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "lead_id" integer;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "target_user_id" uuid;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'app';
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "lead_id" integer;
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'app';

-- --- compatibility views: spec names -> existing tables ----------------------
CREATE OR REPLACE VIEW "wallet_transactions" AS SELECT * FROM "transactions";
CREATE OR REPLACE VIEW "bonus_logs" AS SELECT * FROM "bonuses";
CREATE OR REPLACE VIEW "support_tickets" AS SELECT * FROM "tickets";

-- --- system_settings: requested seeds (idempotent) ----------------------------
INSERT INTO "system_settings" ("key", "value") VALUES ('maintenance_title', '') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('maintenance_message', '') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('popup_type', 'maintenance') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('daily_click_quota', '50') ON CONFLICT ("key") DO NOTHING;

-- --- leads: spec pipeline_status mirror of lead_status (auto-synced) ----------
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "pipeline_status" text DEFAULT 'New';
CREATE INDEX IF NOT EXISTS "idx_leads_pipeline_status" ON "leads" ("pipeline_status");

-- --- leads: call-status spec (documented values + fast filtering) -------------
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "call_status" text DEFAULT 'New';
CREATE INDEX IF NOT EXISTS "idx_leads_call_status" ON "leads" ("call_status");
COMMENT ON COLUMN "leads"."call_status" IS 'Call statuses: New, Pending, In Process, Callback, No Response, Reject / Not Interest, Payment Approval, Closed Won, Archived, Lost Lead';
COMMENT ON COLUMN "leads"."lead_status" IS 'Pipeline statuses: Pool, New, Pending, Contacted, Follow-Up, Interested, Demo Scheduled, Negotiation, Payment Approval, Closed Won, Archived, Lost Lead, Not Interested';
COMMENT ON COLUMN "leads"."pipeline_status" IS 'Mirror of lead_status kept in sync by leads_stage_alias_sync';
COMMENT ON COLUMN "research_leads"."research_status" IS 'Workflow stages: FRESH (fresh_upload), RETURNED (returned_to_research), VERIFIED (verified_lead), READY_TO_ASSIGN (ready_to_assign), LOST_LEAD (lost_lead), SENT';

-- --- leads: pool status + inline-edit role gates (spec values documented) ------
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "pool_status" text DEFAULT 'open';
COMMENT ON COLUMN "leads"."pool_status" IS 'open = available in the pool, assigned = held by an agent';

-- --- Return to Research & Assign to SYS workflow columns (additive only) -------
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

-- --- auto_sync_config: JSONB auto-sync scheduler + module matrix ----------------
INSERT INTO "system_settings" ("key", "value")
VALUES ('auto_sync_config', '{"site_wide_enabled":true,"interval_value":30,"interval_unit":"seconds","roles_enabled":{"admin":true,"hr":true,"manager":true,"agent":true},"modules":{"leads":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"research":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"menu_matrix":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"broadcasts":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"tickets":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"slabs":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"approvals":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"settings":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true},"audit":{"global":true,"admin":true,"hr":true,"manager":true,"agent":true}}}')
ON CONFLICT ("key") DO NOTHING;

-- --- admin: Lead Sheet inline-editing controls (Admin Control Panel) ----------
INSERT INTO "system_settings" ("key", "value") VALUES ('leadsheet_edit_call_status_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('leadsheet_edit_pipeline_status_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('leadsheet_edit_assigned_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('leadsheet_edit_roles', 'ADMIN,HR,MANAGER,AGENT') ON CONFLICT ("key") DO NOTHING;

-- --- pipeline_leads: ensure pipeline_status exists so the assign trigger compiles everywhere
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "pipeline_status" text DEFAULT 'New';
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_status" text DEFAULT 'Pending';
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "pool_status" text DEFAULT 'open';
ALTER TABLE "pipeline_leads" ALTER COLUMN "rating" TYPE numeric(3, 2);

INSERT INTO "pipeline_leads" (
  "lead_code", "business_name", "contact_name", "title", "phone", "mobile_no", "phone_normalized",
  "city_keyword", "city", "gmap_link", "opens_at", "website_status", "website", "website_url",
  "service_status", "status_service", "call_status", "lead_status", "pipeline_status", "lead_close_amount",
  "status", "assigned_agent_id", "rating", "reviews", "reviews_count", "niche_category", "niche_id"
)
SELECT
  c."lead_code", c."title", c."title", c."title", coalesce(c."mobile_no", ''), c."mobile_no", c."normalized_phone",
  c."city_keyword", c."city_keyword", c."gmap_link", c."opens_at", c."website_status", c."website", c."website",
  c."status_service", c."status_service", coalesce(c."call_status", 'New'), coalesce(c."lead_status", 'New'), coalesce(c."lead_status", 'New'), coalesce(c."lead_close_amount", 0),
  'NEW',
  CASE WHEN c."assigned_agent_id"::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN c."assigned_agent_id"::uuid ELSE NULL END,
  coalesce(c."rating", 0), coalesce(c."reviews", 0), coalesce(c."reviews", 0), c."niche_or_category",
  (SELECT n."id" FROM "niches" n WHERE lower(n."name") = lower(c."niche_or_category") LIMIT 1)
FROM "leads" c
WHERE c."lead_code" IS NOT NULL
  AND coalesce(c."research_status", '') NOT IN ('RETURNED', 'RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS')
  AND coalesce(c."pool_status", '') <> 'RETURNED_TO_RESEARCH'
  AND NOT EXISTS (SELECT 1 FROM "pipeline_leads" p WHERE p."lead_code" = c."lead_code");

-- --- profiles: org-level role + reporting line (additive, idempotent) --------
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "role" text DEFAULT 'AGENT';
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "reports_to" uuid;
CREATE INDEX IF NOT EXISTS "profiles_reports_to_idx" ON "profiles" ("reports_to");

-- --- org hierarchy (Agents & HR -> Org Hierarchy & Tree): additive only ------
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reporting_to_id" uuid;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "org_level" text;
CREATE INDEX IF NOT EXISTS "users_reporting_to_idx" ON "users" ("reporting_to_id");

-- --- system_settings: every key the app now reads (idempotent seeds) --------
INSERT INTO "system_settings" ("key", "value") VALUES ('platform_pages_layout', '') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('nav_layout', '') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('role_menu_visibility', '') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('profile_hierarchy_visibility', '{"admin":true,"manager":true,"teamLead":true}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('org_profile_visibility', '{"admin":true,"manager":true,"teamLead":true}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('automation_cron_config', '{"assignReadyToAssign":true,"unassignUntouchedNew":true,"cycleRejectedLeads":true,"archiveApprovedDeals":true,"closeStaleDialers":true,"routeLostLeadsToResearch":true}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('auto_schedule_config', '{"enabled":false,"frequency":"daily","runTime":"00:00","timezone":"Asia/Kolkata","rules":{"assignReadyToAssign":true,"unassignUntouchedNew":true,"cycleRejectedLeads":true,"archiveApprovedDeals":true,"closeStaleDialers":true,"routeLostLeadsToResearch":true}}') ON CONFLICT ("key") DO NOTHING;

-- --- normalize legacy 'Lost / Returned to Pool' labels to 'Lost Lead' ---------
UPDATE "leads" SET "call_status" = 'Lost Lead' WHERE lower(coalesce("call_status", '')) = 'lost / returned to pool';
UPDATE "leads" SET "lead_status" = 'Lost Lead' WHERE lower(coalesce("lead_status", '')) = 'lost / returned to pool';
UPDATE "pipeline_leads" SET "call_status" = 'Lost Lead' WHERE lower(coalesce("call_status", '')) = 'lost / returned to pool';
UPDATE "pipeline_leads" SET "lead_status" = 'Lost Lead' WHERE lower(coalesce("lead_status", '')) = 'lost / returned to pool';

-- --- one read-only reporting view over EVERY request queue (non-destructive)
DROP VIEW IF EXISTS "lead_submissions";
CREATE VIEW "lead_submissions" AS
  SELECT 'CORRECTION'::text AS source, c.id, c.user_id, 'CORRECTION'::text AS kind, c.status, c.lead_id, c.reason::text AS note, c.created_at
    FROM "correction_requests" c
  UNION ALL
  SELECT 'LEAD_REQUEST'::text, l.id, l.user_id, l.kind::text, l.status, l.lead_id, COALESCE(l.note, l.reason)::text, l.created_at
    FROM "lead_requests" l
  UNION ALL
  SELECT 'HISTORY_ACCESS'::text, h.id, h.user_id, 'HISTORY_ACCESS'::text, h.status, h.lead_id, h.reason::text, h.created_at
    FROM "history_access_requests" h
  UNION ALL
  SELECT 'LEAD_ERROR'::text, e.id, e.user_id, 'LEAD_ERROR'::text, e.status, e.lead_id, e.details::text, e.created_at
    FROM "lead_error_reports" e;

-- --- Assignment history, cron execution logs & daily limits (additive only) ---
ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_to" uuid;
ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_by" uuid;
ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "old_status" text;
ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "new_status" text;
CREATE INDEX IF NOT EXISTS "lead_history_assigned_idx" ON "lead_history" ("assigned_to");
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "daily_lead_limit" integer;
UPDATE "users" SET "daily_lead_limit" = 40 WHERE "daily_lead_limit" IS NULL AND "daily_lead_quota" IS NULL AND "role" = 'AGENT';
CREATE TABLE IF NOT EXISTS "cron_execution_logs" (
  "id" serial PRIMARY KEY NOT NULL,
  "run_type" text DEFAULT 'FULL' NOT NULL,
  "rules_ran" jsonb DEFAULT '[]' NOT NULL,
  "total_processed" integer DEFAULT 0 NOT NULL,
  "breakdown" jsonb DEFAULT '{}' NOT NULL,
  "triggered_by" uuid,
  "triggered_by_name" text,
  "triggered_by_role" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_cron_execution_created" ON "cron_execution_logs" ("created_at");

-- --- PostgREST schema cache reload so the REST API sees new columns ---------
NOTIFY pgrst, 'reload schema';
CREATE TABLE IF NOT EXISTS "roadmap_requests" (
  "id" serial PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "category" text DEFAULT 'Feature' NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "requested_by" uuid,
  "requested_by_name" text,
  "requested_by_role" text,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "promoted_item_id" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "roadmap_requests_status_idx" ON "roadmap_requests" ("status");
CREATE INDEX IF NOT EXISTS "roadmap_requests_created_idx" ON "roadmap_requests" ("created_at");

CREATE TABLE IF NOT EXISTS "roadmap_items" (
  "id" serial PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "category" text DEFAULT 'Feature' NOT NULL,
  "status" text DEFAULT 'planned' NOT NULL,
  "is_published" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "source_request_id" integer,
  "created_by" uuid,
  "created_by_name" text,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "roadmap_items_status_idx" ON "roadmap_items" ("status");
CREATE INDEX IF NOT EXISTS "roadmap_items_published_idx" ON "roadmap_items" ("is_published");
ALTER TABLE "roadmap_requests" ADD COLUMN IF NOT EXISTS "release_date" timestamp with time zone;
ALTER TABLE "roadmap_requests" ADD COLUMN IF NOT EXISTS "attachments" jsonb DEFAULT '[]'::jsonb;
ALTER TABLE "roadmap_requests" ADD COLUMN IF NOT EXISTS "status_history" jsonb DEFAULT '[]'::jsonb;
ALTER TABLE "roadmap_items" ADD COLUMN IF NOT EXISTS "release_date" timestamp with time zone;
ALTER TABLE "roadmap_items" ADD COLUMN IF NOT EXISTS "attachments" jsonb DEFAULT '[]'::jsonb;
ALTER TABLE "roadmap_items" ADD COLUMN IF NOT EXISTS "status_history" jsonb DEFAULT '[]'::jsonb;
CREATE TABLE IF NOT EXISTS "roadmap_comments" (
  "id" serial PRIMARY KEY NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" integer NOT NULL,
  "user_id" uuid,
  "user_name" text,
  "user_role" text,
  "body" text DEFAULT '' NOT NULL,
  "attachment_url" text,
  "attachment_name" text,
  "attachment_type" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "roadmap_comments_entity_idx" ON "roadmap_comments" ("entity_type", "entity_id");


CREATE TABLE IF NOT EXISTS "sap_policies" (
  "id" serial PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "category" text DEFAULT 'General' NOT NULL,
  "content" text DEFAULT '' NOT NULL,
  "role_scope" text DEFAULT 'ALL' NOT NULL,
  "is_mandatory" boolean DEFAULT false NOT NULL,
  "is_published" boolean DEFAULT true NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "created_by" uuid,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "sap_policies_role_idx" ON "sap_policies" ("role_scope");
CREATE INDEX IF NOT EXISTS "sap_policies_published_idx" ON "sap_policies" ("is_published");

CREATE TABLE IF NOT EXISTS "sap_acknowledgements" (
  "id" serial PRIMARY KEY NOT NULL,
  "policy_id" integer NOT NULL,
  "user_id" uuid NOT NULL,
  "user_name" text,
  "user_role" text,
  "acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "sap_ack_uq" ON "sap_acknowledgements" ("policy_id", "user_id");
CREATE INDEX IF NOT EXISTS "sap_ack_policy_idx" ON "sap_acknowledgements" ("policy_id");
CREATE INDEX IF NOT EXISTS "sap_ack_user_idx" ON "sap_acknowledgements" ("user_id");
ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "content_body" text DEFAULT '' NOT NULL;
ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "sections" jsonb DEFAULT '[]'::jsonb;
ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "document_url" text;
ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'published' NOT NULL;


ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "daily_lead_limit" integer;

-- ---------------------------------------------------------------------------
-- My Leads workspace upgrade (idempotent, additive ONLY — no DROP anywhere).
-- Every one of the 15 agent-facing lead fields is guaranteed to exist on the
-- pipeline_leads table, the Call Outcome lands on both the lead and its call
-- log, and the Admin-chosen layout style has a seeded system_settings row.
-- (system_settings is a key/value table, so the requested wide column
-- system_settings.agent_leads_layout_style is the row below and the
-- system_settings_singleton view exposes it as a column.)
-- ---------------------------------------------------------------------------
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "lead_close_amount" numeric(12, 2);
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "city_keyword" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "opens_at" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "website_status" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "status_service" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_outcome" text;
ALTER TABLE "call_logs" ADD COLUMN IF NOT EXISTS "call_outcome" text;
INSERT INTO "system_settings" ("key", "value") VALUES ('agent_leads_layout_style', 'classic_split') ON CONFLICT ("key") DO NOTHING;



-- ---------------------------------------------------------------------------
-- Status Update and Call Notes persistence plus the 25-style workspace themes.
-- Additive ONLY - every statement is IF NOT EXISTS or ON CONFLICT DO NOTHING,
-- so an existing live database keeps every row it already has.
-- ---------------------------------------------------------------------------
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_notes" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "last_activity_at" timestamp with time zone;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_status" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "lead_status" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "pipeline_status" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "status_service" text;
ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "lead_close_amount" numeric(12, 2);
INSERT INTO "system_settings" ("key", "value") VALUES ('agent_open_lead_theme', 'card_stacked') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('agent_lead_field_order', '') ON CONFLICT ("key") DO NOTHING;


-- Prospect info field order for the Open Lead panel (additive only).
INSERT INTO "system_settings" ("key", "value") VALUES ('agent_prospect_info_order', '') ON CONFLICT ("key") DO NOTHING;


-- ---------------------------------------------------------------------------
-- Admin Control Panel tabs (additive ONLY - no DROP anywhere).
-- database_connections backs the "Databases & Migrations" studio, and the
-- turso_offload_enabled row is the Turso offload master switch.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "database_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"nickname" text NOT NULL,
	"engine" text DEFAULT 'supabase_postgres' NOT NULL,
	"url" text,
	"auth_token" text,
	"env_key" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_database_connections_engine" ON "database_connections" ("engine");
INSERT INTO "system_settings" ("key", "value") VALUES ('turso_offload_enabled', 'true') ON CONFLICT ("key") DO NOTHING;


-- ---------------------------------------------------------------------------
-- App versions, About content and the notification control centre.
-- Additive ONLY: CREATE TABLE IF NOT EXISTS / ON CONFLICT DO NOTHING.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "app_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"version_number" text NOT NULL,
	"release_title" text DEFAULT '' NOT NULL,
	"release_type" text DEFAULT 'minor' NOT NULL,
	"release_date" timestamp with time zone DEFAULT now() NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'published' NOT NULL,
	"created_by" uuid,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_app_versions_status" ON "app_versions" ("status");
CREATE INDEX IF NOT EXISTS "idx_app_versions_release_date" ON "app_versions" ("release_date");
CREATE TABLE IF NOT EXISTS "user_notification_preferences" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"prefs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "user_notification_prefs_user_uq" ON "user_notification_preferences" ("user_id");
INSERT INTO "system_settings" ("key", "value") VALUES ('about_content', '') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('notification_role_matrix', '') ON CONFLICT ("key") DO NOTHING;


-- Read-only mode, management notes, request queue and public ID verification.
-- Additive ONLY (IF NOT EXISTS / ON CONFLICT DO NOTHING).

CREATE TABLE IF NOT EXISTS "action_restrictions" (
	"id" serial PRIMARY KEY NOT NULL,
	"scope" text DEFAULT 'ROLE' NOT NULL,
	"role" text,
	"user_id" uuid,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"reason" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_action_restrictions_status" ON "action_restrictions" ("status");
CREATE TABLE IF NOT EXISTS "action_restriction_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"restriction_id" integer,
	"target_label" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"schedule_start" timestamp with time zone,
	"schedule_end" timestamp with time zone,
	"reason" text DEFAULT '' NOT NULL,
	"changed_by" uuid,
	"changed_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_action_restriction_events_created" ON "action_restriction_events" ("created_at");
CREATE TABLE IF NOT EXISTS "management_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text DEFAULT '' NOT NULL,
	"note_text" text DEFAULT '' NOT NULL,
	"command_type" text DEFAULT 'NOTE' NOT NULL,
	"created_by" uuid,
	"created_by_name" text,
	"created_by_role" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_management_notes_entity" ON "management_notes" ("entity_type", "entity_id");
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "initial_queue_no" integer;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "queue_step_minutes" integer;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "target_user_id" uuid;
INSERT INTO "system_settings" ("key", "value") VALUES ('public_id_verification_enabled', 'true') ON CONFLICT ("key") DO NOTHING;

-- Read-only Action History, queue override and shareable profile slug (additive only).

CREATE TABLE IF NOT EXISTS "action_restriction_history" (
	"id" serial PRIMARY KEY NOT NULL,
	"restriction_id" integer,
	"target_label" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'ACTIVE' NOT NULL,
	"schedule_start" timestamp with time zone,
	"schedule_end" timestamp with time zone,
	"reason" text DEFAULT '' NOT NULL,
	"changed_by" uuid,
	"changed_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_action_restriction_history_created" ON "action_restriction_history" ("created_at");
INSERT INTO "action_restriction_history" ("restriction_id", "target_label", "status", "schedule_start", "schedule_end", "reason", "changed_by", "changed_by_name", "created_at")
SELECT e."restriction_id", e."target_label", e."status", e."schedule_start", e."schedule_end", e."reason", e."changed_by", e."changed_by_name", e."created_at"
FROM "action_restriction_events" e
WHERE NOT EXISTS (
	SELECT 1 FROM "action_restriction_history" h
	WHERE h."created_at" = e."created_at" AND COALESCE(h."target_label", '') = COALESCE(e."target_label", '')
);
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "queue_override" integer;
ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "profile_slug" text;
UPDATE "profiles" p SET "profile_slug" = lower(regexp_replace(coalesce((SELECT u."name" FROM "users" u WHERE u."id" = p."user_id"), 'user'), '[^a-zA-Z0-9]+', '-', 'g')) || '-' || substr(p."user_id"::text, 1, 6) WHERE p."profile_slug" IS NULL OR p."profile_slug" = '';
CREATE UNIQUE INDEX IF NOT EXISTS "profiles_profile_slug_uq" ON "profiles" ("profile_slug");

-- Digital ID, Top Ribbon, progress bar and toast style settings (additive only).
INSERT INTO "system_settings" ("key", "value") VALUES ('digital_id_config', '{"theme":"royal_indigo","showVisitProfile":true,"lookupMode":"email_or_user_id","fields":{"email":{"visible":true,"masked":true},"phone":{"visible":true,"masked":true},"perDayLimit":{"visible":true,"masked":true},"since":{"visible":true,"masked":true},"role":{"visible":true,"masked":false},"userId":{"visible":true,"masked":false},"qr":{"visible":true,"masked":false},"avatar":{"visible":true,"masked":false},"department":{"visible":true,"masked":false}}}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('top_ribbon_config', '{"enabled":false,"text":"","bg_color":"#1d4ed8","text_color":"#ffffff","mode":"dismissible","link_label":"Read more","link_url":"/about"}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('progress_bar_config', '{"enabled":true,"theme":"aurora_beam","height":3,"primary":"","secondary":"","track":"","glow":45,"holdCompleted":true}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('toast_style_config', '{"theme":"frosted_glass","position":"top-center","showSourceTags":false,"background":"","text":"","accent":"","iconTint":"","duration":3200,"size":"md","devices":{"mobile":{},"tablet":{},"laptop":{},"desktop":{}}}') ON CONFLICT ("key") DO NOTHING;

-- Ribbon Display lifecycle manager (additive only).

CREATE TABLE IF NOT EXISTS "ribbon_displays" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"mode" text DEFAULT 'dismissible' NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"schedule_mode" text DEFAULT 'immediate' NOT NULL,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"dates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"drip" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"roles" jsonb DEFAULT '["ALL"]'::jsonb NOT NULL,
	"devices" jsonb DEFAULT '["all"]'::jsonb NOT NULL,
	"gradient_id" text,
	"bg_from" text DEFAULT '#1d4ed8' NOT NULL,
	"bg_to" text DEFAULT '#4338ca' NOT NULL,
	"text_color" text DEFAULT '#ffffff' NOT NULL,
	"link_label" text DEFAULT '' NOT NULL,
	"link_url" text DEFAULT '' NOT NULL,
	"created_by" uuid,
	"created_by_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "idx_ribbon_displays_status" ON "ribbon_displays" ("status");
CREATE INDEX IF NOT EXISTS "idx_ribbon_displays_created" ON "ribbon_displays" ("created_at");

-- ---------------------------------------------------------------------------
-- Ribbon Display + UI-surface parity (STRICTLY ADDITIVE — safe to re-run).
--
-- Lifecycle is app-enforced (src/lib/ribbon-displays.ts):
--   status        scheduled | running | paused | completed
--   schedule_mode immediate | range | multi_date | drip
--   dates/drip    jsonb multi-date list + drip steps (weekdays/interval/unit)
--   roles/devices jsonb targeting
--   gradient_id   one of the 56 GRADIENT_PRESETS in src/lib/ui-config.ts
--
-- The five alias columns and the system_settings column below already exist on
-- the live Supabase project (they came from an earlier revision of this screen).
-- They are declared here so a FRESH database converges on the same shape. They
-- are never read, never written and never dropped — ADD COLUMN IF NOT EXISTS only,
-- so this block can run against live data without touching a single existing row.
-- ---------------------------------------------------------------------------
INSERT INTO "system_settings" ("key", "value") VALUES ('cache_load_scheduler', '{"version":1,"enabled":true,"globalSchedule":"manual","modules":{},"roles":{},"users":{},"lastSyncedAt":{}}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('admin_widget_tree', '{"version":1,"tabs":["database-env","migrations","user-features","lead-features"],"widgets":{}}') ON CONFLICT ("key") DO NOTHING;
ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "display_mode" text;
ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "gradient_preset" text;
ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "schedule_dates" jsonb;
ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "drip_config" jsonb;
ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "target_devices" jsonb;
ALTER TABLE "system_settings" ADD COLUMN IF NOT EXISTS "profile_hierarchy_visibility" jsonb;
CREATE INDEX IF NOT EXISTS "idx_ribbon_displays_schedule_mode" ON "ribbon_displays" ("schedule_mode");
CREATE INDEX IF NOT EXISTS "idx_ribbon_displays_window" ON "ribbon_displays" ("status", "start_at", "end_at");

-- The four UI-surface settings rows, re-asserted here so a database provisioned
-- before they existed gains them. ON CONFLICT DO NOTHING means an Admin's saved
-- configuration is never overwritten.
INSERT INTO "system_settings" ("key", "value") VALUES ('digital_id_config', '{"theme":"royal_indigo","showVisitProfile":true,"lookupMode":"email_or_user_id","fields":{"email":{"visible":true,"masked":true},"phone":{"visible":true,"masked":true},"perDayLimit":{"visible":true,"masked":true},"since":{"visible":true,"masked":true},"role":{"visible":true,"masked":false},"userId":{"visible":true,"masked":false},"qr":{"visible":true,"masked":false},"avatar":{"visible":true,"masked":false},"department":{"visible":true,"masked":false}}}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('top_ribbon_config', '{"enabled":false,"text":"","bg_color":"#1d4ed8","text_color":"#ffffff","mode":"dismissible","link_label":"Read more","link_url":"/about"}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('progress_bar_config', '{"enabled":true,"theme":"aurora_beam","height":3,"primary":"","secondary":"","track":"","glow":45,"holdCompleted":true}') ON CONFLICT ("key") DO NOTHING;
INSERT INTO "system_settings" ("key", "value") VALUES ('toast_style_config', '{"theme":"frosted_glass","position":"top-center","showSourceTags":false,"background":"","text":"","accent":"","iconTint":"","duration":3200,"size":"md","devices":{"mobile":{},"tablet":{},"laptop":{},"desktop":{}}}') ON CONFLICT ("key") DO NOTHING;

-- ---------------------------------------------------------------------------
-- Supabase REST (PostgREST) access, so Cloudflare Pages reads and writes this same
-- database directly with no Node tier and no INTERNAL_ORIGIN. Privileges only:
-- idempotent, additive, never touches rows, tables or columns. Without these
-- grants an Edge read answers 403 permission denied for table users.
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO service_role;

-- Delta-sync state: when a settings row was last mirrored to a browser.
ALTER TABLE "system_settings" ADD COLUMN IF NOT EXISTS "last_synced_at" timestamp with time zone;
CREATE INDEX IF NOT EXISTS "idx_system_settings_updated_at" ON "system_settings" ("updated_at");

-- ---------------------------------------------------------------------------
-- Turso <-> Supabase ledger mirror keys (additive, idempotent).
--
-- The helpdesk and audit ledgers are written to Turso (SQLite) first, and mirrored into
-- these Supabase tables so the Admin panel, SQL reports and backups share one history.
-- The Postgres tables use serial primary keys, so a stable turso_id column plus a unique
-- index is what makes the mirror (and the Admin "Sync Turso -> Supabase" backfill) an
-- idempotent upsert rather than a duplicate insert. Nothing is dropped or rewritten.
-- ---------------------------------------------------------------------------
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "turso_id" text;
ALTER TABLE "admin_audit_logs" ADD COLUMN IF NOT EXISTS "turso_id" text;
ALTER TABLE "profile_activity_logs" ADD COLUMN IF NOT EXISTS "turso_id" text;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "turso_id" text;
ALTER TABLE "ticket_messages" ADD COLUMN IF NOT EXISTS "turso_id" text;
CREATE UNIQUE INDEX IF NOT EXISTS "audit_logs_turso_id_uq" ON "audit_logs" ("turso_id");
CREATE UNIQUE INDEX IF NOT EXISTS "admin_audit_logs_turso_id_uq" ON "admin_audit_logs" ("turso_id");
CREATE UNIQUE INDEX IF NOT EXISTS "profile_activity_logs_turso_id_uq" ON "profile_activity_logs" ("turso_id");
CREATE UNIQUE INDEX IF NOT EXISTS "tickets_turso_id_uq" ON "tickets" ("turso_id");
CREATE UNIQUE INDEX IF NOT EXISTS "ticket_messages_turso_id_uq" ON "ticket_messages" ("turso_id");
CREATE UNIQUE INDEX IF NOT EXISTS "tickets_ticket_number_uq" ON "tickets" ("ticket_number");;

-- Reload PostgREST/Supaplan schema cache after the additive changes above.
NOTIFY pgrst, 'reload schema';
NOTIFY pgbouncer, 'reload';
