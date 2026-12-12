# Auto Growth Systems — Telecalling CRM & HR Suite
*(Cloned from https://github.com/digitalh21/AWS-Agents-Projet-FOR-Opt-B-1st.git)*

Enterprise telecalling CRM and HR suite with RBAC, a 1M-lead pipeline, approvals, payouts and KYC. Built with Next.js 16 (App Router), React 19, PostgreSQL via Drizzle ORM, Tailwind CSS 4, Radix UI and Lucide icons.

## What's inside

- **Role-based workspaces** — Admin, HR, Manager and Telecalling Agent (`ADMIN | HR | MANAGER | AGENT`), each with its own landing route, sidebar and permissions (`src/lib/rbac.ts`, `src/lib/field-visibility.ts`)
- **Agent console** — mobile-first lead sheet, dialer (`tel:` + WhatsApp deep links), earnings / commission slabs, KYC upload, quota & lead requests, activity / time tracking
- **Staff console** — dashboards, lead pipeline (Kanban + table, 500 leads/page server pagination), lead sheet & CSV import/export, bulk actions, niches, agent slabs, approvals center, commission, broadcasts, tickets, files, videos, audit logs, automation & system settings
- **40+ API routes** under `src/app/api/` — auth, leads, pipeline, approvals, broadcasts, commission, tickets, files/upload, niches, notifications, settings, cron cleanup and health
- **Self-provisioning database** — `src/db/bootstrap.ts` + `bootstrap-sql.ts` create all tables/indexes idempotently on first request; `src/db/schema.ts` is the Drizzle schema (also mirrored in `supabase/schema.sql`)

## Demo accounts

On a completely empty database the login route seeds these accounts automatically (password for all: `password123`):

| Role | Email | Lands on |
|---|---|---|
| Admin | `admin@crm.app` | Admin dashboard |
| HR | `hr@crm.app` | Dashboard |
| Manager | `manager@crm.app` | Dashboard |
| Telecalling Agent | `agent1@crm.app` | Agent console |

You can also seed manually: `DATABASE_URL=... npx tsx src/db/seed.ts`

## Run locally

```bash
npm install
# .env must contain:
# DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/app_db
npm run dev    # http://localhost:3000  → redirects to /login
npm run build && npm run start
```

Optional env: `B2_*` (Backblaze B2 file storage, falls back to Postgres), `SUPABASE_POOLER_REGION` / `SUPABASE_POOLER_PREFIX` (see `src/lib/db-url.ts` — dashboard-pasted DATABASE_URLs are sanitized automatically).

## Environment variables (sandbox — configured & verified)

All of these are set in the sandbox and verified live (check `GET /api/health` — it reports set/unset, effective hosts and authorize status, never secret values):

| Variable | Status | Notes |
|---|---|---|
| `DATABASE_URL` | ✅ Supabase direct `db.<ref>.supabase.co:5432` | Direct hosts are IPv6-only (`ENETUNREACH` from most networks), so the app rewrites it to the IPv4 session pooler (below) |
| `SUPABASE_POOLER_REGION` | ✅ `ap-southeast-1` | |
| `SUPABASE_POOLER_PREFIX` | ⚠️ set to the project ref | **Invalid** — must be `aws-0` (verified: `aws-0` tenant connects, `aws-1` = "tenant not found"). The app now auto-corrects any non-`aws-N` value to `aws-0` in `src/lib/db-url.ts`; fixing the sandbox value to `aws-0` is still recommended |
| `NEXT_PUBLIC_SUPABASE_URL` | ✅ `https://<ref>.supabase.co` | Ref matches `DATABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | ✅ set (`sb_publishable_…` / `sb_secret_…`) | Listed (masked) in Admin → Settings diagnostics; the app itself talks to Supabase via Postgres, not the REST client |
| `AUTH_SECRET` | ✅ set (36 chars) | Signs session cookies in `src/lib/auth.ts` |
| `B2_KEY_ID` / `B2_APP_KEY` / `B2_BUCKET` | ✅ `ags-agents` | `b2_authorize_account` returns 200; bucket-scoped key, region self-corrects to `us-east-005` (`f005`/`s3.us-east-005`) |
| `B2_REGION` / `B2_S3_REGION` | ✅ `"US East"` | Loose label — code falls back to `us-east-005`, confirmed by B2 authorize |
| `B2_PUBLIC_URL` | ⚠️ `//backblazeb2.com` (truncated) | Ignored by design — stored files use the canonical `https://f005.backblazeb2.com/file/ags-agents/<key>` URL until a real CDN/public base (e.g. `https://f005.backblazeb2.com/file/ags-agents`) is set |

## Support & Approvals enhancements

- **Tickets (Support & Requests)** — Delete is available **only once a ticket is resolved/closed** (`RESOLVED`/`REJECTED`), for the ticket owner or Admin/HR/Manager (enforced server-side with 409 otherwise, in the list and in the thread). **Admin & Management** get a per-ticket status dropdown in the list and an instant-apply status dropdown in the thread (agents never see either; `PATCH /api/tickets` remains staff-only). Attachment cards no longer render **Open/Save** buttons — files auto-upload on pick/paste and preview inline. Header shows a **Completed X / Y requests** counter with progress bar.
- **Approvals Center** — Header shows **Completed X / Y requests** (Approved+Rejected across all queues). Every sub-tab (**Deals, Payouts, Corrections, Lead Requests, Replace Leads, History Access**) has dynamic status indicators (pending amber dot + `completed/total` chip on the tab, Pending/Approved/Rejected counts + completed bar inside) and a **Pending/Approved/Rejected dropdown on every item**, decided ones included. Status changes are real-time: the decision APIs accept a direct `status` target and apply/reverse side effects (deal wallet credits, payout wallet moves, lead (re)assignment) instead of the old one-way "already reviewed" lock.

## Requested schema (applied to live Supabase)

`supabase/requested-schema.sql` applies the requested tables additively (idempotent, already run against the live project and also wired into `src/db/bootstrap-sql.ts` so fresh databases self-provision the same way):

- **System Settings** — the app stores settings as key/value rows in `system_settings` (not a wide table), so the requested wide row maps to: `click_quota_enabled`, `daily_click_quota=50` (**new** — per-agent quota falls back to this in `src/lib/activity-tracking.ts`), `secure_link_enabled` (hover URL concealment), `security_guard_enabled` (banking security), `live_activity_enabled`, `popup_enabled/title/message` (maintenance popup; `maintenance_*` aliases are kept in sync on write), and `lead_status_display_mode` (**new**, default `'dropdown'` — Admin Control Panel → “Lead status display — My Leads” toggles how statuses appear on the agent **My Leads** view: the fixed status pill tabs and status counter cards were removed from the top of My Leads and replaced by this Admin-controlled filter; `buttons` shows inline pills with counts, `dropdown` shows one clean select, also applied to the lead popup status picker and Lead Sheet filter; agents pick changes up dynamically within ~20s via feature-flag polling, no reload). A `system_settings_singleton` view exposes the exact requested wide, `id=1` shape. Seeds use `ON CONFLICT DO NOTHING`, so existing Admin choices are never overwritten.
- **Niches** — seeded `Real Estate, Digital Marketing, Healthcare, Restaurants, Local Services` (with required `slug`/`color`) on conflict of slug.
- **Leads** — `lead_code VARCHAR(50)`, `rating DECIMAL(3,2)`, defaults `call_status='Pending'`, `lead_status='New'` (app writes canonical statuses explicitly; defaults serve external SQL inserts).
- **Tickets / Ticket Messages** — `idx_tickets_status` added; `ticket_messages` gained `sender_id`/`message` alias columns, a `ticket_id → tickets(id) ON DELETE CASCADE` FK, and a sync trigger so writes via either column naming work.
- **Approvals** — existing companion table gained `type`, `requester_id`, `details`, `amount` (+ `idx_approvals_type_status`); status stays the canonical `PENDING/APPROVED/REJECTED` enum.
- **Performance indexes** — `idx_leads_agent`, `idx_leads_niche`, `idx_leads_status`, `idx_tickets_user`, `idx_tickets_status`, `idx_approvals_type_status` all present (verified live).

## Changes made while loading this clone into the sandbox

1. **Fixed malformed `package.json`** in the upstream repo (a duplicated trailing `"scripts"` block made it invalid JSON) — merged into a single valid manifest and installed the Radix / lucide-react / sonner / tailwind-merge / tsx dependencies.
2. **Fixed duplicated `export const runtime = 'edge'`** in `src/app/layout.tsx` and switched all `edge` runtimes to `nodejs` — the app uses the Node `pg` Pool, which cannot run on the Edge runtime; this is required for the local PostgreSQL instance (the Cloudflare `pages:build` script is kept for reference).
3. Removed the template's leftover `drizzle.config.json` (the repo's `drizzle.config.ts` is canonical) and `desktop.ini`.
4. **Closed four `src/db/bootstrap-sql.ts` gaps that broke fresh-database self-provisioning.** The bootstrap DDL had drifted from `src/db/schema.ts`: it `ALTER`ed tables/columns that it never created, so on an *empty* Postgres `ensureTables()` threw `relation "approvals" does not exist` and login 500'd. (On the source Supabase database these objects already existed, which is why the bug was invisible upstream.) Added idempotent DDL for the 4 missing tables — `approvals`, `impersonation_logs`, `transactions`, `profiles` — and the 14 missing columns:
   - `users`: `is_impersonating`, `original_admin_id`, `theme_preference`
   - `pipeline_leads`: `category_name`, `is_access_approved`
   - `uploads`: `file_category`, `is_manual_upload`
   - `broadcasts`: `format`, `is_persistent`, `media_type`
   - `broadcast_comments`: `is_private`
   - `broadcast_templates`: `category`, `is_system`, `media_type`

   Enum-backed columns are created as `text` with the canonical default, matching the convention already used throughout `bootstrap-sql.ts`. Everything is `IF NOT EXISTS`, so an existing database (including Supabase) is untouched.
5. **Verified the clone end-to-end against local PostgreSQL** — `npx tsx src/db/seed.ts` provisions all 41 schema tables + the `system_settings_singleton` view and seeds the 4 demo accounts; a column-level diff of `src/db/schema.ts` against the live `information_schema` now reports **no missing tables or columns**. `next typegen`, `tsc --noEmit` (0 errors) and `next build` all pass.
