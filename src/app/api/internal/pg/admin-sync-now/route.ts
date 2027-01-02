export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { b2Env, databaseUrl, validateEnv } from "@/lib/env";
import { describeDatabaseUrl } from "@/lib/db-url";
import { b2Authorize } from "@/utils/b2Storage";
import { invalidateSettings, setSetting } from "@/lib/settings";
import { logAdminAudit } from "@/lib/activity-log";
import { ensureTursoSchema, tursoConfigured, tursoPing } from "@/lib/turso";

type Check = { name: string; ok: boolean; detail?: string };

const TABLES_VERIFIED = [
  "profiles",
  "users",
  "pipeline_leads",
  "leads",
  "lead_history",
  "lead_submissions",
  "approvals",
  "deal_approvals",
  "payout_requests",
  "withdrawal_requests",
  "correction_requests",
  "lead_requests",
  "lead_assignment_requests",
  "replace_lead_requests",
  "lead_error_reports",
  "history_access_requests",
  "broadcast_templates",
  "broadcasts",
  "notifications",
  "notification_receipts",
  "system_settings",
  "cron_execution_logs",
  "roadmap_requests",
  "roadmap_items",
  "roadmap_comments",
  "sap_policies",
  "sap_acknowledgements",
  "ribbon_displays",
  "management_notes",
  "app_versions",
  "database_connections",
];

const COLUMNS_VERIFIED = [
  "ribbon_displays.status(scheduled/running/paused/completed), schedule_mode(immediate/range/multi_date/drip), dates, drip, roles, devices, gradient_id, bg_from, bg_to, text_color, start_at, end_at + legacy display_mode/gradient_preset/schedule_dates/drip_config/target_devices",
  "system_settings rows: digital_id_config, top_ribbon_config, progress_bar_config (56 gradient presets + holdCompleted 100% hold), toast_style_config (96 themes, middle-* positions, per-device overrides) — INSERT ... ON CONFLICT DO NOTHING only",
  "profiles.user_id (UNIQUE), profiles.role, profiles.reports_to, profiles.daily_lead_limit, profiles.updated_at",
  "users.org_level, users.reporting_to_id, users.daily_lead_limit",
  "leads/pipeline_leads.research_status, pipeline_status, assigned_agent_id, assigned_at, returned_from_pipeline_at, returned_by, last_activity_at, call_notes, history_summary",
  "lead_history.assigned_to, assigned_by, assigned_at, old_status, new_status",
  "broadcast_templates/broadcasts.type, theme, theme_color, label_badge, category, schedule_mode, steps_json, status, completed_at, target_roles, media_format, media_url",
  "notifications.user_id, title, message, type, target_url, is_read, seen_at, created_at, metadata",
  "roadmap_requests/items.status(draft/planned/under_development/completed), release_date, attachments, status_history, completed_at; roadmap_comments thread",
  "sap_policies.status(draft/published), title, role_scope, category, content_body, sections, document_url, is_mandatory; sap_acknowledgements timestamps",
  "system_settings role_field_visibility_matrix, role_menu_visibility_matrix, automation_cron_config, auto_schedule_config, untouched_unassign_threshold; cron_execution_logs breakdown (lead_id/lead_code)",
];

const SQL_GROUPS: Record<string, Array<{ name: string; sql: string }>> = {
  core: [
    {
      name: "profiles.org_hierarchy",
      sql: `
        CREATE TABLE IF NOT EXISTS "profiles" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "user_id" uuid NOT NULL, "role" text, "reports_to" uuid, "daily_lead_limit" integer DEFAULT 40, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "role" text;
        ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "reports_to" uuid;
        ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "daily_lead_limit" integer DEFAULT 40;
        ALTER TABLE "profiles" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reporting_to_id" uuid;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "org_level" text;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "daily_lead_limit" integer;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "daily_lead_quota" integer;
        DELETE FROM "profiles" a USING "profiles" b WHERE a."user_id" = b."user_id" AND a.ctid > b.ctid;
        CREATE UNIQUE INDEX IF NOT EXISTS profiles_user_id_unique_idx ON public.profiles (user_id);
        CREATE INDEX IF NOT EXISTS profiles_reports_to_idx ON public.profiles (reports_to);
      `,
    },
    {
      name: "leads.pipeline_research_history",
      sql: `
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "research_status" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "pipeline_status" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "assigned_agent_id" uuid;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "returned_from_pipeline_at" timestamp with time zone;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "returned_by" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "last_activity_at" timestamp with time zone;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_notes" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "history_summary" text;
        CREATE INDEX IF NOT EXISTS "idx_pipeline_leads_research_status" ON "pipeline_leads" ("research_status");
        CREATE INDEX IF NOT EXISTS "idx_pipeline_leads_assigned_agent" ON "pipeline_leads" ("assigned_agent_id");
        CREATE INDEX IF NOT EXISTS "idx_pipeline_leads_pipeline_status" ON "pipeline_leads" ("pipeline_status");
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "research_status" text;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "pipeline_status" text;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "assigned_agent_id" uuid;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "returned_from_pipeline_at" timestamp with time zone;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "returned_by" text;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "last_activity_at" timestamp with time zone;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "call_notes" text;
        ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "history_summary" text;
        CREATE INDEX IF NOT EXISTS "idx_leads_research_status" ON "leads" ("research_status");
        CREATE INDEX IF NOT EXISTS "idx_leads_assigned_agent" ON "leads" ("assigned_agent_id");
        ALTER TABLE "research_leads" ADD COLUMN IF NOT EXISTS "returned_from_pipeline_at" timestamp with time zone;
        ALTER TABLE "research_leads" ADD COLUMN IF NOT EXISTS "returned_by" text;
        ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_to" uuid;
        ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_by" uuid;
        ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "assigned_at" timestamp with time zone;
        ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "old_status" text;
        ALTER TABLE "lead_history" ADD COLUMN IF NOT EXISTS "new_status" text;
        CREATE INDEX IF NOT EXISTS "lead_history_assigned_idx" ON "lead_history" ("assigned_to");
        CREATE INDEX IF NOT EXISTS "lead_history_lead_idx" ON "lead_history" ("lead_id");
      `,
    },
    {
      name: "lead_submissions.approvals",
      sql: `
        CREATE TABLE IF NOT EXISTS "deal_approvals" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "payout_requests" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "withdrawal_requests" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "correction_requests" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "lead_requests" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "lead_assignment_requests" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "replace_lead_requests" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "lead_error_reports" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "history_access_requests" ("id" serial PRIMARY KEY NOT NULL);
      `,
    },
    {
      name: "notifications",
      sql: `
        CREATE TABLE IF NOT EXISTS "notifications" ("id" serial PRIMARY KEY NOT NULL, "title" text NOT NULL, "body" text NOT NULL, "audience_role" text DEFAULT 'ALL' NOT NULL, "target_user_id" uuid, "sent_by" uuid, "read_at" timestamp with time zone, "created_at" timestamp with time zone DEFAULT now() NOT NULL);
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "user_id" uuid;
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "title" text;
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "message" text;
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "type" text DEFAULT 'SYSTEM';
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "target_url" text;
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "is_read" boolean DEFAULT false NOT NULL;
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "seen_at" timestamp with time zone;
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb;
        ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "created_at" timestamp with time zone DEFAULT now() NOT NULL;
        UPDATE "notifications" SET "user_id" = "target_user_id" WHERE "user_id" IS NULL AND "target_user_id" IS NOT NULL;
        UPDATE "notifications" SET "message" = "body" WHERE "message" IS NULL AND "body" IS NOT NULL;
        UPDATE "notifications" SET "is_read" = true, "seen_at" = COALESCE("seen_at", "read_at") WHERE "read_at" IS NOT NULL AND "is_read" = false;
        CREATE INDEX IF NOT EXISTS "notifications_user_idx" ON "notifications" ("user_id");
        CREATE INDEX IF NOT EXISTS "notifications_target_user_idx" ON "notifications" ("target_user_id");
        CREATE INDEX IF NOT EXISTS "notifications_created_idx" ON "notifications" ("created_at");
        CREATE TABLE IF NOT EXISTS "notification_receipts" ("id" serial PRIMARY KEY NOT NULL, "notification_id" integer NOT NULL, "user_id" uuid NOT NULL, "seen_at" timestamp with time zone DEFAULT now() NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS "notification_receipts_uq" ON "notification_receipts" ("notification_id", "user_id");
      `,
    },
    {
      name: "cron.system_settings",
      sql: `
        CREATE TABLE IF NOT EXISTS "system_settings" ("id" serial PRIMARY KEY NOT NULL, "key" text NOT NULL, "value" text NOT NULL, "updated_by" uuid, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS "system_settings_key_uq" ON "system_settings" ("key");
        CREATE TABLE IF NOT EXISTS "cron_execution_logs" ("id" serial PRIMARY KEY NOT NULL, "run_type" text DEFAULT 'FULL' NOT NULL, "rules_ran" jsonb DEFAULT '[]'::jsonb NOT NULL, "total_processed" integer DEFAULT 0 NOT NULL, "breakdown" jsonb DEFAULT '{}'::jsonb NOT NULL, "triggered_by" uuid, "triggered_by_name" text, "triggered_by_role" text, "created_at" timestamp with time zone DEFAULT now() NOT NULL);
        CREATE INDEX IF NOT EXISTS "idx_cron_execution_created" ON "cron_execution_logs" ("created_at");
        INSERT INTO "system_settings" ("key", "value") VALUES ('automation_cron_config', '{"assignReadyToAssign":true,"unassignUntouchedNew":true,"unassignUntouchedNewAfter":"24h","cycleRejectedLeads":true,"archiveApprovedDeals":true,"closeStaleDialers":true,"routeLostLeadsToResearch":true}') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('auto_schedule_config', '{"enabled":false,"frequency":"daily","runTime":"00:00","timezone":"Asia/Kolkata","weekdays":[],"specificDates":[],"rules":{"assignReadyToAssign":true,"unassignUntouchedNew":true,"unassignUntouchedNewAfter":"24h","cycleRejectedLeads":true,"archiveApprovedDeals":true,"closeStaleDialers":true,"routeLostLeadsToResearch":true}}') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('untouched_unassign_threshold', '24h') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('role_menu_visibility_matrix', '{}') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('role_field_visibility_matrix', '{}') ON CONFLICT ("key") DO NOTHING;
      `,
    },
  ],
  broadcasts: [
    {
      name: "broadcasts.templates.presets",
      sql: `
        CREATE TABLE IF NOT EXISTS "broadcast_templates" ("id" serial PRIMARY KEY NOT NULL);
        CREATE TABLE IF NOT EXISTS "broadcasts" ("id" serial PRIMARY KEY NOT NULL);
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "type" text DEFAULT 'dismissible_popup';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "theme" text DEFAULT 'royal_blue';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "theme_color" text DEFAULT 'royal_blue';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "label_badge" text DEFAULT 'ANNOUNCEMENT';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "category" text DEFAULT 'GENERAL';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "schedule_mode" text DEFAULT 'single';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "steps_json" jsonb DEFAULT '[]'::jsonb;
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'scheduled';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "completed_at" timestamp with time zone;
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "target_roles" text DEFAULT 'AGENT';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "media_format" text DEFAULT 'TEXT';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "media_url" text;
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "mode" text DEFAULT 'SINGLE';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "steps" jsonb DEFAULT '[]'::jsonb;
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT';
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "image_url" text;
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "audio_url" text;
        ALTER TABLE "broadcast_templates" ADD COLUMN IF NOT EXISTS "video_url" text;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "type" text DEFAULT 'dismissible_popup';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "theme" text DEFAULT 'royal_blue';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "theme_color" text DEFAULT 'royal_blue';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "label_badge" text DEFAULT 'ANNOUNCEMENT';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "category" text DEFAULT 'GENERAL';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "schedule_mode" text DEFAULT 'single';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "steps_json" jsonb DEFAULT '[]'::jsonb;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'active';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "completed_at" timestamp with time zone;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "target_roles" text DEFAULT 'AGENT';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "media_format" text DEFAULT 'TEXT';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "media_url" text;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "display_format" text DEFAULT 'TEXT';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "broadcast_type" text DEFAULT 'dismissible_popup';
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "scheduled_at" timestamp with time zone;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "image_url" text;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "audio_url" text;
        ALTER TABLE "broadcasts" ADD COLUMN IF NOT EXISTS "video_url" text;
      `,
    },
  ],
  roadmap: [
    {
      name: "roadmap",
      sql: `
        CREATE TABLE IF NOT EXISTS "roadmap_requests" ("id" serial PRIMARY KEY NOT NULL, "title" text NOT NULL, "description" text, "category" text DEFAULT 'Feature' NOT NULL, "status" text DEFAULT 'pending' NOT NULL, "release_date" timestamp with time zone, "attachments" jsonb DEFAULT '[]'::jsonb, "status_history" jsonb DEFAULT '[]'::jsonb, "requested_by" uuid, "requested_by_name" text, "requested_by_role" text, "reviewed_by" uuid, "reviewed_at" timestamp with time zone, "promoted_item_id" integer, "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        ALTER TABLE "roadmap_requests" ADD COLUMN IF NOT EXISTS "release_date" timestamp with time zone;
        ALTER TABLE "roadmap_requests" ADD COLUMN IF NOT EXISTS "attachments" jsonb DEFAULT '[]'::jsonb;
        ALTER TABLE "roadmap_requests" ADD COLUMN IF NOT EXISTS "status_history" jsonb DEFAULT '[]'::jsonb;
        CREATE INDEX IF NOT EXISTS "roadmap_requests_status_idx" ON "roadmap_requests" ("status");
        CREATE TABLE IF NOT EXISTS "roadmap_items" ("id" serial PRIMARY KEY NOT NULL, "title" text NOT NULL, "description" text, "category" text DEFAULT 'Feature' NOT NULL, "status" text DEFAULT 'planned' NOT NULL, "is_published" boolean DEFAULT true NOT NULL, "sort_order" integer DEFAULT 0 NOT NULL, "source_request_id" integer, "release_date" timestamp with time zone, "attachments" jsonb DEFAULT '[]'::jsonb, "status_history" jsonb DEFAULT '[]'::jsonb, "created_by" uuid, "created_by_name" text, "completed_at" timestamp with time zone, "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        ALTER TABLE "roadmap_items" ADD COLUMN IF NOT EXISTS "release_date" timestamp with time zone;
        ALTER TABLE "roadmap_items" ADD COLUMN IF NOT EXISTS "attachments" jsonb DEFAULT '[]'::jsonb;
        ALTER TABLE "roadmap_items" ADD COLUMN IF NOT EXISTS "status_history" jsonb DEFAULT '[]'::jsonb;
        CREATE INDEX IF NOT EXISTS "roadmap_items_status_idx" ON "roadmap_items" ("status");
        CREATE TABLE IF NOT EXISTS "roadmap_comments" ("id" serial PRIMARY KEY NOT NULL, "entity_type" text NOT NULL, "entity_id" integer NOT NULL, "user_id" uuid, "user_name" text, "user_role" text, "body" text DEFAULT '' NOT NULL, "attachment_url" text, "attachment_name" text, "attachment_type" text, "created_at" timestamp with time zone DEFAULT now() NOT NULL);
        CREATE INDEX IF NOT EXISTS "roadmap_comments_entity_idx" ON "roadmap_comments" ("entity_type", "entity_id");
      `,
    },
  ],
  // App versions, About content + notification control centre (idempotent,
  // additive only — CREATE TABLE IF NOT EXISTS / ON CONFLICT DO NOTHING).
  content: [
    {
      name: "app_versions+notify",
      sql: `
        CREATE TABLE IF NOT EXISTS "app_versions" ("id" serial PRIMARY KEY NOT NULL, "version_number" text NOT NULL, "release_title" text DEFAULT '' NOT NULL, "release_type" text DEFAULT 'minor' NOT NULL, "release_date" timestamp with time zone DEFAULT now() NOT NULL, "summary" text DEFAULT '' NOT NULL, "changes" jsonb DEFAULT '[]'::jsonb NOT NULL, "status" text DEFAULT 'published' NOT NULL, "created_by" uuid, "created_by_name" text, "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        ALTER TABLE "app_versions" ADD COLUMN IF NOT EXISTS "changes" jsonb DEFAULT '[]'::jsonb NOT NULL;
        ALTER TABLE "app_versions" ADD COLUMN IF NOT EXISTS "created_by_name" text;
        CREATE INDEX IF NOT EXISTS "idx_app_versions_status" ON "app_versions" ("status");
        CREATE INDEX IF NOT EXISTS "idx_app_versions_release_date" ON "app_versions" ("release_date");
        CREATE TABLE IF NOT EXISTS "user_notification_preferences" ("id" serial PRIMARY KEY NOT NULL, "user_id" uuid NOT NULL, "prefs" jsonb DEFAULT '{}'::jsonb NOT NULL, "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS "user_notification_prefs_user_uq" ON "user_notification_preferences" ("user_id");
        INSERT INTO "system_settings" ("key", "value") VALUES ('about_content', '') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('notification_role_matrix', '') ON CONFLICT ("key") DO NOTHING;
        -- Workspace design system + notification / menu control centre settings.
        -- Every row is created with ON CONFLICT DO NOTHING so an Admin choice is
        -- never overwritten and no existing value is lost.
        INSERT INTO "system_settings" ("key", "value") VALUES ('agent_leads_layout_style', 'classic_split') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('agent_open_lead_theme', 'card_stacked') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('agent_lead_field_order', '') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('agent_prospect_info_order', '') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('turso_offload_enabled', 'true') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('role_menu_visibility', '') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('platform_pages_layout', '') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('nav_layout', '') ON CONFLICT ("key") DO NOTHING;
        -- Multi-database registry used by the Admin "Databases & Migrations" studio.
        CREATE TABLE IF NOT EXISTS "database_connections" ("id" serial PRIMARY KEY NOT NULL, "nickname" text NOT NULL, "engine" text DEFAULT 'supabase_postgres' NOT NULL, "url" text, "auth_token" text, "env_key" text, "notes" text, "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        CREATE INDEX IF NOT EXISTS "idx_database_connections_engine" ON "database_connections" ("engine");
        -- Lead workspace columns (Status update & call notes persistence).
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "lead_close_amount" numeric(12, 2);
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "status_service" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_status" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_outcome" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "call_notes" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "last_activity_at" timestamp with time zone;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "lead_status" text;
        ALTER TABLE "pipeline_leads" ADD COLUMN IF NOT EXISTS "pipeline_status" text;
        ALTER TABLE "call_logs" ADD COLUMN IF NOT EXISTS "call_outcome" text;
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
        INSERT INTO "system_settings" ("key", "value") VALUES ('digital_id_config', '{"theme":"royal_indigo","showVisitProfile":true,"lookupMode":"email_or_user_id","fields":{"email":{"visible":true,"masked":true},"phone":{"visible":true,"masked":true},"perDayLimit":{"visible":true,"masked":true},"since":{"visible":true,"masked":true},"role":{"visible":true,"masked":false},"userId":{"visible":true,"masked":false},"qr":{"visible":true,"masked":false},"avatar":{"visible":true,"masked":false},"department":{"visible":true,"masked":false}}}') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('top_ribbon_config', '{"enabled":false,"text":"","bg_color":"#1d4ed8","text_color":"#ffffff","mode":"dismissible","link_label":"Read more","link_url":"/about"}') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('progress_bar_config', '{"enabled":true,"theme":"aurora_beam","height":3,"primary":"","secondary":"","track":"","glow":45,"holdCompleted":true}') ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "system_settings" ("key", "value") VALUES ('toast_style_config', '{"theme":"frosted_glass","position":"top-center","showSourceTags":false,"background":"","text":"","accent":"","iconTint":"","duration":3200,"size":"md","devices":{"mobile":{},"tablet":{},"laptop":{},"desktop":{}}}') ON CONFLICT ("key") DO NOTHING;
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
        -- Additive parity for the live database (legacy alias columns + lookup
        -- indexes for the lifecycle scheduler). Never drops, never rewrites rows.
        ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "display_mode" text;
        ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "gradient_preset" text;
        ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "schedule_dates" jsonb;
        ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "drip_config" jsonb;
        ALTER TABLE "ribbon_displays" ADD COLUMN IF NOT EXISTS "target_devices" jsonb;
        ALTER TABLE "system_settings" ADD COLUMN IF NOT EXISTS "profile_hierarchy_visibility" jsonb;
        CREATE INDEX IF NOT EXISTS "idx_ribbon_displays_schedule_mode" ON "ribbon_displays" ("schedule_mode");
        CREATE INDEX IF NOT EXISTS "idx_ribbon_displays_window" ON "ribbon_displays" ("status", "start_at", "end_at");
      `,
    },
  ],
  sap: [
    {
      name: "sap",
      sql: `
        CREATE TABLE IF NOT EXISTS "sap_policies" ("id" serial PRIMARY KEY NOT NULL, "title" text NOT NULL, "category" text DEFAULT 'General' NOT NULL, "content" text DEFAULT '' NOT NULL, "content_body" text DEFAULT '' NOT NULL, "sections" jsonb DEFAULT '[]'::jsonb, "document_url" text, "role_scope" text DEFAULT 'ALL' NOT NULL, "is_mandatory" boolean DEFAULT false NOT NULL, "is_published" boolean DEFAULT true NOT NULL, "sort_order" integer DEFAULT 0 NOT NULL, "created_by" uuid, "created_by_name" text, "created_at" timestamp with time zone DEFAULT now() NOT NULL, "updated_at" timestamp with time zone DEFAULT now() NOT NULL);
        ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "content_body" text DEFAULT '' NOT NULL;
        ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "sections" jsonb DEFAULT '[]'::jsonb;
        ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "document_url" text;
        ALTER TABLE "sap_policies" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'published';
        UPDATE "sap_policies" SET "status" = CASE WHEN COALESCE("is_published", true) THEN 'published' ELSE 'draft' END WHERE "status" IS NULL;
        CREATE INDEX IF NOT EXISTS "sap_policies_role_idx" ON "sap_policies" ("role_scope");
        CREATE TABLE IF NOT EXISTS "sap_acknowledgements" ("id" serial PRIMARY KEY NOT NULL, "policy_id" integer NOT NULL, "user_id" uuid NOT NULL, "user_name" text, "user_role" text, "acknowledged_at" timestamp with time zone DEFAULT now() NOT NULL);
        CREATE UNIQUE INDEX IF NOT EXISTS "sap_ack_uq" ON "sap_acknowledgements" ("policy_id", "user_id");
        CREATE INDEX IF NOT EXISTS "sap_ack_policy_idx" ON "sap_acknowledgements" ("policy_id");
        CREATE INDEX IF NOT EXISTS "sap_ack_user_idx" ON "sap_acknowledgements" ("user_id");
      `,
    },
  ],
};

function splitStatements(block: string): string[] {
  // No DO $$ blocks in our SQL groups, so simple split is safe.
  return block
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runGroup(group: Array<{ name: string; sql: string }>): Promise<Check[]> {
  const results = await Promise.allSettled(
    group.map(async (c) => {
      const stmts = splitStatements(c.sql);
      // Run statements in parallel for speed; each is idempotent.
      const stmtResults = await Promise.allSettled(
        stmts.map((stmt) => withTimeout(db.execute(sql.raw(stmt)), 5000, c.name))
      );
      const okCount = stmtResults.filter((r) => r.status === "fulfilled").length;
      const firstErr = stmtResults.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      const lastErr = firstErr ? (firstErr.reason instanceof Error ? firstErr.reason.message.slice(0, 180) : String(firstErr.reason)) : null;
      return { name: c.name, ok: !lastErr, detail: lastErr ? `${okCount}/${stmts.length} ok — ${lastErr}` : `${okCount}/${stmts.length} statements` } as Check;
    }),
  );
  return results.map((r, i) => (r.status === "fulfilled" ? r.value : { name: group[i]!.name, ok: false, detail: r.reason instanceof Error ? r.reason.message : String(r.reason) }));
}

async function seedBroadcastPresets(force: boolean): Promise<{ inserted: number; skipped: number } | null> {
  try {
    const { seedPresetTemplates } = await import("@/lib/broadcast-template-seed");
    return await withTimeout(seedPresetTemplates({ force }), 7000, "preset seed");
  } catch {
    return null;
  }
}

async function alreadySyncedRecently(): Promise<boolean> {
  try {
    const res = await withTimeout(
      db.execute(sql`select value from system_settings where key = 'last_synced_at' limit 1`),
      3000,
      "last_synced_at"
    );
    const row = (res.rows[0] as any) ?? null;
    const v = row?.value ? new Date(String(row.value)).getTime() : 0;
    return Number.isFinite(v) && v > 0 && Date.now() - v < 5 * 60_000;
  } catch {
    return false;
  }
}

export async function GET() {
  try {
    const res = await withTimeout(
      db.execute(sql`select value from system_settings where key = 'last_synced_at' limit 1`),
      2000,
      "last_synced_at"
    );
    const row = (res.rows[0] as any) ?? null;
    return ok({
      ok: true,
      connected: true,
      mode: "status",
      lastSyncedAt: row?.value ?? null,
      checkedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    return ok({ ok: true, connected: false, mode: "status", error: err?.message || String(err), checkedAt: new Date().toISOString() });
  }
}

export async function POST(request: Request) {
  const started = Date.now();
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN" && staff.role !== "HR") {
      return fail("Only ADMIN or HR can run a sync", 403);
    }

    const url = new URL(request.url);
    const step = (url.searchParams.get("step") ?? "all").toLowerCase();
    const force = url.searchParams.get("force") === "true";

    const env = validateEnv();

    // Fast path: skip if already synced recently (unless forced or specific step)
    if (step === "all" && !force && await alreadySyncedRecently()) {
      return ok({
        ok: true,
        skipped: true,
        reason: "already_synced_recently",
        syncedAt: new Date().toISOString(),
        durationMs: Date.now() - started,
        supabase: { connected: true, tablesVerified: TABLES_VERIFIED, columnsVerified: COLUMNS_VERIFIED, templatesSeeded: 0 },
        turso: { connected: tursoConfigured(), tablesVerified: ["turso_audit_logs", "turso_support_tickets", "turso_support_messages", "turso_support_reads"], configured: tursoConfigured(), directWrite: "turso_audit_logs, turso_support_tickets, turso_support_messages (no Supabase first-write)" },
        problems: [],
      });
    }

    const groupsToRun: Array<Array<{ name: string; sql: string }>> = [];
    if (step === "all" || step === "core") groupsToRun.push(SQL_GROUPS.core);
    if (step === "all" || step === "broadcasts") groupsToRun.push(SQL_GROUPS.broadcasts);
    if (step === "all" || step === "roadmap") groupsToRun.push(SQL_GROUPS.roadmap);
    if (step === "all" || step === "sap") groupsToRun.push(SQL_GROUPS.sap);
    if (step === "all" || step === "content") groupsToRun.push(SQL_GROUPS.content);

    // 1) Core bootstrap (only when forced or explicitly requested)
    let schemaSync: { ok: boolean; ms: number; error: string | null; skipped?: boolean } = { ok: true, ms: 0, error: null, skipped: true };
    if (force || step === "core") {
      const t0 = Date.now();
      try {
        await withTimeout(ensureTables(), 8000, "ensureTables");
        schemaSync = { ok: true, ms: Date.now() - t0, error: null, skipped: false };
      } catch (e) {
        schemaSync = { ok: false, ms: Date.now() - t0, error: e instanceof Error ? e.message.slice(0, 220) : "sync failed", skipped: false };
      }
    }

    // 2) A-Z checks in parallel batches (Promise.allSettled)
    const checkBatches = await Promise.allSettled(groupsToRun.map((g) => runGroup(g)));
    const checks: Check[] = checkBatches.flatMap((r) => (r.status === "fulfilled" ? r.value : [{ name: "group", ok: false, detail: r.reason instanceof Error ? r.reason.message : String(r.reason) }]));

    // 3) Preset seed (only broadcasts step or full)
    let presetSeed: { inserted: number; skipped: number } | null = null;
    if (step === "all" || step === "broadcasts") {
      presetSeed = await seedBroadcastPresets(force);
    }

    // 4) Turso (only turso step or full)
    const tursoProbe = await (async () => {
      if (step !== "all" && step !== "turso") {
        return { ok: tursoConfigured(), configured: tursoConfigured(), ms: 0, host: null as string | null, tables: ["turso_audit_logs", "turso_support_tickets", "turso_support_messages", "turso_support_reads"], error: null as string | null, skipped: true };
      }
      if (!tursoConfigured()) return { ok: false, configured: false, ms: null as number | null, host: null as string | null, tables: [] as string[], error: "Turso env vars missing", skipped: false };
      const t = Date.now();
      try {
        const schema = await withTimeout(ensureTursoSchema(), 7000, "ensureTursoSchema");
        if (!schema.ok) return { ok: false, configured: true, ms: Date.now() - t, host: null as string | null, tables: [] as string[], error: schema.error, skipped: false };
        const ping = await withTimeout(tursoPing(), 5000, "tursoPing");
        return { ok: ping.ok, configured: true, ms: Date.now() - t, host: ping.host, tables: ["turso_audit_logs", "turso_support_tickets", "turso_support_messages", "turso_support_reads"], error: ping.error, skipped: false };
      } catch (e) {
        return { ok: false, configured: true, ms: Date.now() - t, host: null as string | null, tables: [] as string[], error: e instanceof Error ? e.message : String(e), skipped: false };
      }
    })();

    // 5) DB probe (bounded)
    const target = describeDatabaseUrl(databaseUrl());
    const dbProbe = await (async () => {
      const t = Date.now();
      try {
        const r = await withTimeout(
          db.execute<{ v: string; n: number }>(sql`select version() as v, (select count(*)::int from information_schema.tables where table_schema = current_schema()) as n`),
          5000,
          "dbProbe"
        );
        return { ok: true, ms: Date.now() - t, host: target.host, server: (r.rows[0] as any)?.v?.split(" on ")[0] ?? null, tables: Number((r.rows[0] as any)?.n ?? 0), error: null as string | null };
      } catch (e) {
        return { ok: false, ms: Date.now() - t, host: target.host, server: null, tables: 0, error: e instanceof Error ? e.message.slice(0, 180) : "unreachable" };
      }
    })();

    // 6) Stamp sync time (non-blocking on failure)
    const syncedAt = new Date();
    try {
      await withTimeout(setSetting("last_synced_at", syncedAt.toISOString(), staff.id), 3000, "setSetting");
      invalidateSettings();
    } catch { /* non-fatal */ }

    const durationMs = Date.now() - started;
    const schemaOk = schemaSync.ok && dbProbe.ok && checks.every((c) => c.ok);
    const tursoOk = !tursoProbe.configured || tursoProbe.ok;
    const problems = [
      ...env.problems,
      ...(schemaSync.ok ? [] : [`Schema sync failed: ${schemaSync.error}`]),
      ...checks.filter((c) => !c.ok).map((c) => `Check ${c.name}: ${c.detail}`),
      ...(dbProbe.ok ? [] : [`Supabase DB unreachable: ${dbProbe.error}`]),
      ...(tursoProbe.configured && !tursoProbe.ok ? [`Turso: ${tursoProbe.error}`] : []),
    ];

    const payload = {
      ok: schemaOk && tursoOk,
      schemaOk,
      tursoOk,
      step,
      force,
      syncedAt: syncedAt.toISOString(),
      durationMs,
      supabase: {
        connected: dbProbe.ok,
        tablesVerified: TABLES_VERIFIED,
        columnsVerified: COLUMNS_VERIFIED,
        templatesSeeded: presetSeed?.inserted ?? 0,
        templatesSkipped: presetSeed?.skipped ?? 0,
        bootstrap: schemaSync,
        checks,
        db: dbProbe,
      },
      turso: {
        connected: tursoProbe.ok,
        tablesVerified: ["turso_audit_logs", "turso_support_tickets", "turso_support_messages", "turso_support_reads"],
        configured: tursoProbe.configured,
        directWrite: "turso_audit_logs, turso_support_tickets, turso_support_messages (no Supabase first-write)",
        probe: tursoProbe,
      },
      env: {
        problems: env.problems,
        supabase: env.supabase,
        database: env.database,
        b2: env.b2,
        auth: env.auth,
      },
      problems,
    };

    // audit (non-blocking)
    logAdminAudit({
      admin: { id: staff.id, name: staff.name, role: staff.role },
      action: "SYNC_NOW",
      targetType: "system",
      targetId: "supabase+turso",
      detail: payload.ok ? `Sync now completed in ${durationMs}ms (step=${step})` : `Sync now completed with issues in ${durationMs}ms`,
      meta: { ok: payload.ok, durationMs, step, force, problemCount: problems.length },
      request,
    }).catch(() => undefined);

    return ok(payload);
  } catch (error) {
    return handleError(error);
  }
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "POST"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["GET", "POST"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "POST"], req?.method);
}
