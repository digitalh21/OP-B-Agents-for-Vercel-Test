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

## Environment variables (this sandbox)

This copy runs against the sandbox's local PostgreSQL — no Supabase or Backblaze B2 credentials are configured, so uploads fall back to Postgres. `GET /api/health` reports exactly what the process sees (never secret values).

| Variable | Value here | Notes |
|---|---|---|
| `DATABASE_URL` | `postgresql://postgres:postgres@127.0.0.1:5432/app_db` | Local PostgreSQL 15. `src/lib/db-url.ts` only rewrites Supabase hosts, so loopback URLs are dialled as-is |
| `AUTH_SECRET` | set (48 chars) | Signs the `tc_session` cookie (`src/lib/auth.ts`). Required in production — a missing/short secret throws instead of falling back to a placeholder |
| `PGPOOL_MAX` | `10` | Client pool size (floored at 8 by `src/lib/env.ts`) |
| `NEXT_PUBLIC_SUPABASE_*`, `SUPABASE_SERVICE_ROLE_KEY` | unset | Reported as `issues` by `/api/health`; the app is fully functional on Postgres |
| `B2_*` | unset | `storage.driver = "postgres-fallback"` — uploads are stored in `uploads` |
| `TURSO_*` | unset | The edge/Turso routes fall back to the Postgres bridges under `/api/internal/pg/*` |

The login gate is enforced (`AUTH_BYPASS_ROLE` unset), so the preview opens on `/login`, which lists the demo accounts above.

## Admin Control Panel → My Leads & Open Lead design system

Everything below lives in **Settings → Admin Control Panel** (route `/settings`) and is persisted in Supabase `system_settings`; agents pick changes up through the feature-flag poll (~20s, no reload).

| Setting key | What it controls |
|---|---|
| `agent_leads_layout_style` | **My Leads Layout & Theme — 25 styles** (Classic Split Desk, Compact CRM Table + Drawer, Focus Dialer, Kanban, Modern Cards, Dark Midnight, Mobile Bottom Sheet, Minimal Glass, High-Contrast Call Center, Soft Pastel SaaS, Emerald Growth Desk, Royal Indigo Pro, Warm Amber Dialer, Slate Monochrome Ultra, Cyber Neon Dark, Compact List + KPI Ribbon, Two-Column Masonry, Ticket Feed, Spreadsheet Dense Pro, Split-Top/Detail-Bottom, Floating Action Cards, Clean Notion, Corporate Blue Enterprise, Sunset Gradient, Ultra-Clean Minimalist). Each style = layout family + palette/radius/shadow/typography tokens; the picker renders the **real** workspace component with sample leads as a live preview. |
| `agent_open_lead_theme` | **Open Lead Theme & Style — 10 themes** (Clean Tabbed Detail, 2-Column Bento Grid, Drawer Compact, Dark Focus Sheet, Card Sections Stacked, Sticky Call Bar + Scroll, Corporate Bordered Table, Soft Glass Modal, Split Info + Action Panel, Timeline First View) applied whenever an agent opens any lead, with a live preview. Structural features: sticky Call/WhatsApp/Submit bar, two-column bento, section jump-nav, compact density, timeline-first focus. |
| `agent_prospect_info_order` | **Prospect info order** — the 17 fields of the `Open Lead → Prospect info` panel (Niche, Call Outcome, Pipeline, Phone, Phone (E.164), Google Maps, Website, Contact, Assigned, Rating, Your reviews, Competitor, City Keyword, Opens at, Website Status, Status Service, Lead Close Amount). Edited in the same builder with drag-and-drop / ↑ / ↓ / Visible-Hidden and persisted as an ordered JSON array; the panel renders strictly in that order (stored JSON is parsed tolerantly, so stale/partial/duplicate entries can never crash or duplicate React keys). |

| `agent_lead_field_order` | **Lead Field Order & Grouping Builder** — a tree/hierarchy editor covering all 15 lead fields: drag-and-drop or ↑/↓ reorder, Visible/Hidden toggle, move between the collapsible groups `Core Info`, `Contact & Links`, `Business & Rating`, `Status & Deal`, plus an Open Lead preview. Stored as an ordered JSON array; `Open Lead` renders fields **strictly** in that order/grouping (empty value = default order). |

### Status Update & Call Notes — root cause & fix (v2)

**The "status reverts immediately on click" bug.** `lead-modal.tsx`'s data loader was a `useCallback` that depended on `onClose`, and the parent (`agent-console.tsx`) passes an inline arrow. Every parent render — the 20-second feature-flag poll, a list refresh, an optimistic KPI patch — therefore produced a new `load` identity, re-ran `useEffect(() => void load(), [load])`, and called `setStatus(serverValue)`, wiping the pill the agent had just clicked.

- `load` now depends on `leadId` only; parent callbacks (`onClose`, `onChanged`) are held in refs and the parent also memoises them.
- Draft state (`selectedStatus`, `callOutcome`, `callNotes`, `leadCloseAmount`) is reset **only** when the loaded lead id actually changes (or after a successful save) — every user edit sets a dirty flag that background re-syncs respect.
- The clicked status stays visually active immediately. It is reverted **only** when the Supabase request actually fails, and then the exact server message is shown inline and as a toast.
- The API returns the **fresh committed lead row** (same projection as `GET /api/agent/leads/[id]`, ~35 keys), which the modal applies to its detail panel at once; the list badge and KPI counts are patched from the same response.
- Turso audit is best-effort: an explicit `try/catch` plus a 4-second race, so Turso latency can never revert or break the Supabase write.

### Status Update & Call Notes — original root cause & fix

The "Submit & lock report" flow used to return **HTTP 409 on the second submit** ("Report already submitted"), which the UI surfaced as an error toast, so a status change never reached PostgreSQL after the first report. Fixes:

1. **Append-only reports** — every submit writes a new `call_logs` row and never overwrites earlier notes (the old one-shot lock is gone); `POST`, `PUT` and `PATCH` are all accepted, so no `405` is possible, and every response is JSON.
2. **Safe JSON parsing** — `readJsonSafe()` turns a non-JSON/HTML response into a readable error instead of `Unexpected token 'A'`; the exact error text is shown inline *and* as a toast.
3. **Complete Supabase write** in one update: `status`, `lead_status`, `pipeline_status`, `call_status`, `call_outcome`, `call_notes`, `lead_close_amount` (and `deal_amount`), `last_activity_at`, `last_touched_at`, `call_count + 1`, optional `status_service`, `callback_at`, plus auto-unassign for No Response / Reject.
4. **Direct-to-Turso audit** in a fail-open `try/catch` capped at 900 ms (`turso_audit_logs` via `@libsql/client/web`), plus an Edge-runtime beacon `POST /api/audit/lead-event` (`export const runtime = "edge"`) that writes the same event straight to Turso without blocking the UI.
5. **Instant UI feedback** — the saved response is echoed back, so the list badge, KPI stage counts, active detail panel and the "Recent call history" strip update immediately, then re-sync from the server.

### Non-destructive schema hygiene

`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` only (no `DROP`): `pipeline_leads` gains `lead_close_amount`, `city_keyword`, `opens_at`, `website_status`, `status_service`, `call_outcome`, `call_status`, `lead_status`, `pipeline_status`, `call_notes`, `last_activity_at`; `call_logs` gains `call_outcome`; `system_settings` rows are seeded with `ON CONFLICT (key) DO NOTHING` for `agent_leads_layout_style`, `agent_open_lead_theme` and `agent_lead_field_order`.

## v3.1 — 96 toast themes, 52 progress themes, Ribbon Display lifecycle manager & device adaptation

### 1. Feedback & Toast Notification Style — **96 themes**, Middle positions, per-device overrides
`Admin → User Features → Feedback & Toast Notification Style`:
- **96 themes** in 6 searchable groups: Glass & Floating (8) · Pills & Chips (8) · Cards & Ribbons (9) · Console & Retro (8) · Editorial & Pastel (7) · **Gradient Spectrums (56 built from the shared 50+ gradient presets: Aurora, Sunset Glow, Royal Indigo, Cyber Neon, Emerald Mint, Rose Gold, Ocean Depth, Solar Flare, Violet Flux, Peach Coral, Berry Blast, Lava Red, Arctic Cyan, Gold Rush, Midnight Iris, Matcha Mist, Electric Lime, Cotton Candy, Amber Dusk, Sapphire Wave, Galaxy, Mango Tango, Dragonfruit, Sunrise …)**.
- **Full 3 × 3 position grid** — Top / **Middle** / Bottom × Left / Center / Right. Sonner only knows top/bottom, so the Middle row is positioned by CSS (`[data-sonner-toaster].ags-toast-middle` + the `data-x-position` attribute) with no layout conflict.
- **Per-device configuration**: scope selector for `All devices (default)` + **Android/Mobile (<640px, 9:16)**, **Tablet (640–1024)**, **Laptop (1024–1440)**, **Desktop (>1440)** — each with its own theme, position, Background/Text/Accent colours, size (S/M/L) and duration, plus **Copy Desktop to All** and **Inherit global**. The runtime resolves the override from the live viewport width (`deviceKeyForWidth`) and re-resolves on resize.
- Custom colour pickers (Background/start, Text, Accent/border, Icon tint), auto-dismiss 1.5–12 s, source-tag toggle, live preview and **Test toast** (per device scope). Persisted in `system_settings.toast_style_config`.

### 2. `Ribbon Display` — full lifecycle manager (parity with Banners & Popups) + 50+ gradients
`Announcement Management → Ribbon Display` is now a complete manager backed by the new **`ribbon_displays`** table:
- **Lifecycle sub-tabs with live DB counts**: `New Ribbon Display` · `Scheduled (N)` · `Running Ribbon Displays (N)` · `Paused (N)` · `Completed Ribbon Displays (N)`.
- **Templates gallery** (one click fills the form): System Maintenance, Urgent Announcement, Monthly Target Push, Holiday Notice, New Feature Launch, Payment/Payout Update, Training Reminder, Server Sync Live, Policy Update, Celebration Banner.
- **Scheduling**: Immediate · Single date range (`start_at` → `end_at`) · **Multi-date selector** · **Drip / recurring** (weekdays, every-day, show once per session) — evaluated by `isRibbonLive()`.
- **Targeting**: roles (`All Roles` / Super Admin / Sales Manager / HR Manager / Team Lead / Agent) and devices (`All`, Mobile, Tablet, Laptop, Desktop).
- **56 gradient presets** with search + custom Start/End/Text colour pickers and a live preview bar.
- **Both display modes**: `dismissible` (× for the session) and `sticky_peek` (≈10 % peek strip, click to expand) — always sticky at the very top (z-50) **in normal flow**, so the header/sidebar/content start below it.
- **Row actions**: Pause, Resume, Edit, Duplicate, Complete Now, Delete — all persisted in Supabase and audited to **Turso** (`RIBBON_CREATED / UPDATED / PAUSED / RESUMED / COMPLETED / DUPLICATED / DELETED`, non-blocking). `PATCH` also accepts the legacy single-ribbon `top_ribbon_config` flags path, so existing setups keep rendering.

### 3. Top Browser Load / Progress Bar — **52 theme presets** + colours
Expanded from 36 to **52** themes (adds a **Spectrum Gradients** group built from the gradient presets) in 5 searchable groups, keeping Start / End / Track colour pickers, glow intensity (0–100), height 2–8 px and **Completed 100% Hold**. Persisted in `system_settings.progress_bar_config`.

### 4. Native-feel device adaptation
- Toast + ribbon runtimes bucket the viewport (`<640` mobile · `640–1024` tablet · `1024–1440` laptop · `>1440` desktop) and re-evaluate on resize.
- New CSS: the toast column is clamped to `min(100vw − 16px, 420px)` on phones; dialogs never exceed the viewport; `.ags-grid-adaptive` (2-column tablet rhythm), `.ags-prose` (72ch laptop measure), `.ags-wide` (centred 1560px desktop workspace). Existing safeguards retained: root `overflow-x: clip`, safed-area utilities, 44px tap targets, bottom-sheet dialogs on mobile.
- Verified **27 routes × 4 session roles** (ADMIN · MANAGER · HR · AGENT) all render `200` with no server error, across Lead Management, Announcement Management (incl. Ribbon), Agents & HR & Automation, About, Admin Control Panel, Help Desk, Approvals, Profile/Digital ID and verify-id.

### Schema
`ribbon_displays` is created idempotently (`CREATE TABLE IF NOT EXISTS`, 22 columns + 2 indexes) by `src/db/bootstrap-sql.ts` **and** the `content` group of `/api/admin/sync-now` (`52/52 statements OK`). Zero `DROP`s.

## v3.0 — performance pass, 36-theme progress bar & 40-theme feedback styles

### Performance
- **`ensureTursoSchema()` is now one-time.** The additive `ALTER TABLE` list used to run on **every** call (4 Turso round-trips per request). It is memoised per process: measured `first = 1715 ms, then 0 ms, 0 ms`.
- **The app shell no longer blocks on bootstrapping.** `ensureSeed()` and `ensureTursoSchema()` are kicked off in the background (both are memoised and internally time-boxed); the layout awaits only the session, then runs `nichesForRole`, `getPublicFlags`, `allLeadsCount` and `requestCountsFor` in one parallel round-trip.
- **Read-only probe cached** (`readOnlyFor`, 3 s TTL, invalidated by `invalidateSettings()`), so `getPublicFlags()` on every page load / 20 s poll no longer issues an `action_restrictions` query each time.
- **Turso audit writes are fire-and-forget** on the hot mutations (lead status/notes report, call start, ticket create/update/delete) — the Supabase row is committed first and the audit continues in the background (still 4 s-capped, errors swallowed).
- **Keep-alive hub tabs** (`src/lib/use-keep-alive.ts`): a tab, once visited, stays mounted and is hidden with `display:none`, so switching back is instant — no refetch, no spinner. Applied to Lead Management, Announcement Management, Agents & HR & Automation, the About hub and the 4 Admin Control Panel tabs. Only the active tab is rendered on the server, so first paint is unchanged (none of the hub modules poll internally).
- Measured warm navigation: `/dashboard 0.81s`, `/lead-sheet 0.67s`, `/announcements 0.68s`, `/approvals 0.80s`, `/settings 1.1s` (cold first hit 2.9 s → all subsequent hits ~1 s or less).

### Top Browser Load / Progress Bar — **36 themes** + custom colours
`Admin → User Features → Top Browser Load / Progress Bar`. Themes grouped & searchable:
- **Gradients (10):** Aurora Beam, Sunset Pulse, Ocean Horizon, Neon Synth, Rose Gold, Emerald Mint, Violet Flux, Solar Flare, Cyber Lime, Berry Crush
- **Solid & Executive (8):** Royal Indigo, Crisp Cobalt, Midnight Slate, Ruby Alert, Amber Gold, Teal Pro, Graphite Mono, Crimson Edge
- **Animated & Effects (9):** Segmented Steps, Striped Barber, Shimmer Glow, Laser Tracer, Comet Tail, Dual-Wave, Pulse Dot, Glitch Bar, Chrome Sheen
- **Glass & Minimal (9):** Frost Glass, Hairline Ultra, Soft Pastel, Neon Shadow, Carbon Rail, Cotton Candy, Forest Canopy, Copper Wire, Ice Cyan

Custom controls: **Primary colour**, **Secondary / gradient end**, **Track / background**, **Glow intensity (0–100)**, **height 2–8 px** and a **Completed 100% Hold** toggle, all with a live preview. Persisted in `system_settings.progress_bar_config`.

**New behaviour** (`TopProgress`): climbs `0 → 18 → 42 → 64 → 80 → 88%` while the internal refresh runs, then **snaps to 100 % and stays visible** as a slim completed bar with a "Synced" pill (9 s, resets on the next action). `holdCompleted:false` fades it instead. Triggers: route changes, link/button/tab clicks, form submits and the `ags-busy` event.

### Feedback & Toast Notification Style — **40 themes** + custom colours
- **Glass & Floating (8)**, **Pills & Chips (8)**, **Cards & Ribbons (9)**, **Console & Retro (8)**, **Editorial & Pastel (7)**.
- Custom controls: **Background**, **Text**, **Accent / border**, **Icon tint**, **Position** (4), **Auto-dismiss duration (1.5–12 s)**, **Hide technical source labels**, live preview and an instant **Test toast** button (fires the real `AppToaster`). Persisted in `system_settings.toast_style_config`.
- `<AppToaster>` is themed server-side for the first paint (login page included) and updates live from the flag poll via the `ags-toast-style` event. Legacy ids (`gradient_beam`, `crisp_pill`, `dark_console`, …) remain valid aliases, so previously stored configs keep working.

### Schema
No new tables — same four settings keys (`digital_id_config`, `top_ribbon_config`, `progress_bar_config`, `toast_style_config`) plus `queue_overrides`, seeded idempotently (`49/49 statements OK` in `/api/admin/sync-now?step=content&force=true`). Zero `DROP`s.

## v2.9 — Digital ID settings, queue controls everywhere, Ribbon Display, progress bar & toast themes

### 1. Digital ID Card & Verification settings (`Admin → User Features`)
New **`Digital ID Card & Verification Settings`** panel (persisted in `system_settings.digital_id_config` + `public_id_verification_enabled`):
- **Master Enable/Disable** for the public `/verify-id` lookup.
- **Field Visibility & Masking matrix** for `Email`, `Phone Number`, `Per Day Limit`, `Since`, `Role`, `User ID`, `QR Code`, `Avatar`, `Department`: **Visible/Hidden** and **Masked (first 2 chars + `*`) / Plain** per field.
- **Card customisation:** theme (`Executive Dark`, `Clean Slate`, `Emerald Pro`, `Royal Indigo`), show/hide the **Visit User Profile** slug button, and the default lookup mode (`Email or User ID` / email only / User ID only).

`/api/public/verify-id` (`GET ?q=`, `POST {q}`) — and its alias `/api/verify-id` — is strictly public (no auth) and **applies the matrix server-side**: hidden fields are omitted from the payload entirely, masked fields keep only 2 chars (`ag************`, `+9***********`, `5**`, `20**`), plain fields return the raw value. Lookup is case-insensitive/trimmed and matches **email, short User ID, profile slug or UUID**. The card renders a **live SVG QR** (pure-JS `qrcode`, Edge-safe) with themed palettes, clear error/disabled states, and the login page keeps the **Verify Digital ID Card** link.

### 2. Queue # everywhere + always-visible Internal Note
- New shared **`POST /api/queue/adjust`** (management only, read-only-guarded, audited): `{ ticketId, delta | queueNo }` for help-desk tickets and `{ entity, entityId, delta | queueNo }` for **approvals, lead requests and corrections**. It persists `queue_override` in Supabase (`tickets.queue_override` + the durable `system_settings.queue_overrides` map) and Turso, and never drops below 1.
- `<QueueBadge>` is rendered for **agents and management** on help-desk rows/thread **and** on Approvals Center deal rows and Lead Submissions rows. Management gets **`−1`**, **`−5`** and **`Edit Queue #`** controls on every badge; non-ticket rows derive a deterministic base (`40 + id % 21`, step `2 + id % 2`) so both sides compute the same number, then honour the stored override.
- **`Management Notes & Commands`** is expanded by default everywhere (Help Desk, Approvals Center, Lead Submissions, Agent Profiles, Open Lead) — no "Show" click — and remains `403` + stripped from API payloads for agents.

### 3. Announcement Management → 4th tab: **Ribbon Display**
`/announcements?tab=ribbon` configures the site-wide **Top Ribbon** (`system_settings.top_ribbon_config`): `enabled`, `text`, `bg_color`, `text_color`, `mode` (`dismissible` | `sticky_peek`), `link_label`, `link_url`, with a live preview. `<TopRibbon />` renders **sticky at the very top of the viewport (`z-50`) in normal document flow**, so the header, sidebar and page always start *below* it. `dismissible` adds an `×` that hides it for the session; `sticky_peek` collapses to a ~7px peek strip on click and expands again when the strip is clicked.

### 4. Top browser load / progress bar (`Admin → User Features`)
`system_settings.progress_bar_config` → `enabled`, theme (`Gradient Beam`, `Solid Brand`, `Neon Pulse`, `Minimal Slim`, `Segmented`) and height (`2/3/5/6 px`). `<TopProgress />` animates `0 → 12 → 45 → 78 → 85 → 100%` on every route change, link/button/tab/submit click and `ags-busy` event.

### 5. Feedback & toast themes (`Admin → User Features`)
`system_settings.toast_style_config` → theme (`Glass Floating`, `Crisp Pill`, `Side Accent Card`, `Dark Console`, `Soft Pastel`, `Minimal Bordered`), position (`Top Right/Center`, `Bottom Right/Center`) and a **technical source-tag** toggle. `<AppToaster />` reads the style on the server for the first paint (login page included) and updates live from the flag poll via the `ags-toast-style` event. Raw strings were replaced with clean copy (`Signed in successfully`, `Changes saved`, `Queue moved forward — number reduced by 5`, `Lead status updated`, `Help desk ticket created`).

### Schema
Additive only — `49/49 statements OK` in `/api/admin/sync-now?step=content&force=true`: the four new `system_settings` keys (`digital_id_config`, `top_ribbon_config`, `progress_bar_config`, `toast_style_config`) plus `queue_overrides`, seeded with `ON CONFLICT DO NOTHING`. Zero `DROP`s.

## v2.8 — read-only polish, public verification, queue controls & profile slugs

### 1. Role & User-Based Read-Only Mode (Admin → User Features)
- Status options are exactly **`Active`** and **`Scheduled for disable actions`** (optional `start_at` / `end_at`); `COMPLETED` remains the archive state.
- The list section **"Active & Scheduled rules (N)"** sits directly below the form and defaults to showing **Active + Scheduled** together (chips: *Active & Scheduled · Completed · All*).
- Every **Scheduled** row has **`Activate Now`** (instant `PATCH → ACTIVE` in Supabase); every Active/Scheduled row has **`Delete`**.
- **Action History** uses the new `action_restriction_history` table and records **Created · Scheduled · Activated · Edited · Completed · Deleted** events (the legacy `action_restriction_events` rows were backfilled once, idempotently). Every history row has its own **Delete** (`DELETE /api/admin/action-restrictions/events?id=`), audited to Turso.
- **Enforcement:** `assertWritable()` rejects every mutation with `403 { ok:false, error:"Read-only mode is active for your account/role." }` (message unified across the Supabase and Turso paths), and the workspace is wrapped in `.read-only-guard` so **no button, link, tab, switch, input or select can fire** while a rule is active. `Super Admin` is never restrictable. `flags.readOnly` is viewer-aware on every poll.

### 2. Public Digital ID verification (`/verify-id`)
- New canonical **`/api/public/verify-id`** (`GET ?q=`, `POST { q }`, `OPTIONS`, JSON fallbacks for PUT/PATCH/DELETE) — strictly public, no auth.
- Lookup is **case-insensitive + trimmed** and accepts a **User Email, the short User ID (`AGS-1005`) or the profile slug**, matched against `users` + `profiles` in Supabase.
- **Server-side masking** (first two characters visible, rest `*`): `ag************`, `+9***********`, `5**`, `20**`; the raw fields never leave the server.
- **Enable / disable** switch `Public Digital ID Card Verification (/verify-id)` in *Admin → User Features → Feature switches* (`public_id_verification_enabled`). When off, `/verify-id` shows **"Verification is currently disabled"** and the API answers `disabled:true`.

### 3. Queue # everywhere + `-1 / -5 / Edit Queue #` + always-visible Internal Note
- `<QueueBadge>` renders the live Queue # for **agents and management** on every help-desk row and in the ticket thread (40–60 base, +10…20 per new request, −1 every 2–3 minutes).
- For management it now carries **`−1`**, **`−5`** and **`Edit Queue #`** (inline input + Save) controls. `POST /api/support/queue` accepts `delta` or an absolute `queueNo`, persists `initial_queue_no` + **`queue_override`** (which wins over the countdown, so both sides see the lowered number immediately), mirrors it in Supabase (`tickets.queue_override` when the row exists **and** the durable `system_settings.queue_overrides` map) and audits `QUEUE_NUMBER_ADJUSTED` to Turso.
- **`Management Notes & Commands`** is **always expanded** (no "Show" click) on Help Desk, Approvals Center, Lead Submissions, Agent Profiles and Open Lead — and is still never rendered or returned for an agent session (`403`).

### 4. Digital ID popup + unique profile slug
- `View Digital ID Card` opens the card inside a **popup Sheet** (backdrop / Escape close, mobile scroll) with the live **QR code** and a **`Visit User Profile`** footer button that navigates to **`/profiles/<unique_slug>`** (no Print/PDF button).
- `profiles.profile_slug` (unique) is generated deterministically (`<name>-<uuid6>`, e.g. `sales-manager-9dc210`) and backfilled idempotently; `/profiles/[slug]` resolves it (and falls back to recomputing the slug for any user), `/api/profiles/slug` exposes it, and `/api/agent/profile?userId=` accepts a slug too.

### Schema (idempotent, additive — `45/45 statements OK` in `/api/admin/sync-now` → `?step=content&force=true`)
`action_restriction_history` (+ index) with one-time backfill from `action_restriction_events`; `tickets.queue_override`; `profiles.profile_slug` (+ unique index) with deterministic backfill; `system_settings.public_id_verification_enabled` / `queue_overrides`. Turso gets `queue_override` through the tolerant per-statement `ALTER` list. Zero `DROP`s.

## Read-only mode, management notes, request queue & Digital ID verification (v2.7)

### Role & User-Based Read-Only Mode ("Disable Actions")
`Admin Control Panel → User Features → Role & User-Based Read-Only Mode (Disable Actions)` (directly below the App Version manager):
- **Scope:** by **role** (Sales Manager · HR Manager · Team Lead · Agent — Super Admin is never listed and `ruleTargets()` short-circuits for ADMIN) or by a **specific user** (searchable picker).
- **Statuses:** `Active` · `Scheduled for Disable` (start + optional end) · `Completed`. Rule filters (All / Active / Scheduled / Completed) show both live and scheduled rules side by side; a **Scheduled** rule carries an **Activate now** button, an Active one **Restore / Complete Now**, a Completed one **Re-activate**, and every rule has **Delete**.
- **Action history:** every disable / schedule / edit / complete / delete is recorded (`action_restriction_events`) and shown in a filterable table with a **per-row delete** (`DELETE /api/admin/action-restrictions/events?id=`, itself audited to Turso). Deleting a rule leaves a "Rule deleted" row in the history.
- **Enforcement (both layers):** the API guard `assertWritable()` answers `403 { ok:false, error:"Account/role is currently in read-only mode." }` on every mutation (tickets POST/PATCH/DELETE, agent requests, lead status/notes, profile & KYC saves, notification preferences, management notes); and the workspace is wrapped in `.read-only-guard` so **every button, link, tab, switch, input and select is inert** (`pointer-events: none`). A sticky red banner explains why. `flags.readOnly` is computed per viewer in `/api/settings/public` (and `getPublicFlags({id, role})`), so the state is correct on every 20s poll. Super Admin is always exempt.

### Management-only private notes & commands
`src/lib/management-notes.ts` + `/api/admin/management-notes` (`GET/POST/PATCH/PUT/DELETE`, every verb role-gated). Mounted — **always expanded, no click needed** — in **Help Desk**, **Approvals Center**, **Lead Submissions**, **Agent Profiles** and **Open Lead**. An agent session gets `403 Management notes are restricted to management roles` and the component renders nothing at all, so the rows never reach an agent.

### Dynamic request Queue #
`src/lib/request-queue.ts` is deterministic: a ticket stores `initial_queue_no` (first request **40–60**, each further request **+10…+20**) and `queue_step_minutes` (**2–3**), and the displayed number is `max(1, initial − floor(elapsedMinutes / stepMinutes))` — no cron, no polling, survives refresh. Shown to **everyone** (agents and management) via `<QueueBadge>` on each ticket row and in the thread. **Management gets a "−1" control** on the badge: `POST /api/support/queue { ticketId, delta }` (staff only, read-only-guarded, audited) persists a lower starting value, so the number drops for every viewer. Works on the Turso path (`adjustTicketQueue`) and the Supabase `tickets` fallback. Its `ADD COLUMN` statements moved out of the batched DDL into a tolerant per-statement list, so the Turso bootstrap is idempotent ("duplicate column" is ignored).

### Management-initiated help desk ticket
The new-ticket sheet in Help Desk has a **"Raise on behalf of (management only)"** searchable user picker; `POST /api/support/tickets` accepts `targetUserId` (staff only, verified through the Node bridge) and files the ticket in that user's queue while recording the author.

### Digital ID Card popup, QR & public verification
- **Profile → `View Digital ID Card`** now opens a **popup** (`Sheet`) with the card, a **live QR code** (pure-JS `qrcode` → inline SVG, Edge-safe) encoding `/verify-id?q=<User ID>`, and a **`Visit User Profile`** button that links to that user's profile by **unique slug** (`/agents/AGS-1004` — `/api/agent/profile?userId=` accepts a UUID *or* the short User ID).
- **`/verify-id`** is public (no login) and linked from the **login page** (`Verify Digital ID Card`). Lookup by **email or User ID**; the API masks **server-side**: email `ag************`, phone `+9***********`, per-day limit `5**`, since `20**` (first two characters visible, rest `*`).
- **`public_id_verification_enabled`** toggle lives in `Admin → User Features → Feature switches`; OFF makes `/api/verify-id` answer `{ ok:false, disabled:true }`.
- `/digital-id/[userId]` remains available as a full-page variant (card + QR + Visit User Profile; the old Print/PDF button is gone).

### Schema (idempotent, additive)
`action_restrictions`, `action_restriction_events`, `management_notes`, `tickets.initial_queue_no` / `queue_step_minutes` / `target_user_id`, `system_settings.public_id_verification_enabled` — created by `src/db/bootstrap-sql.ts` **and** the `content` group of `/api/admin/sync-now` (`38/38 statements OK`), zero `DROP`s. Every change writes audit rows straight to `turso_audit_logs` (`ACTION_RESTRICTION_*`, `ACTION_RESTRICTION_HISTORY_DELETED`, `MANAGEMENT_NOTE_ADDED`, `QUEUE_NUMBER_ADJUSTED`, `TICKET_CREATED_ON_BEHALF`).

## PWA + all-device responsiveness

### Installable Progressive Web App (Android Chrome "Add to Home Screen")
| Piece | Where | Notes |
|---|---|---|
| Manifest | `public/manifest.json` (linked from `metadata.manifest`) | `name`, `short_name` ("AGS CRM"), `start_url`/`scope` `/`, `display: standalone`, `orientation: portrait-primary`, `theme_color #1d4ed8`, `background_color`, icons **192**, **512** and **maskable** 192/512, plus 4 app shortcuts (My Leads, Lead Management, Announcement Management, About). |
| Icons | `public/icons/icon-192.png`, `icon-512.png`, `icon-180.png` (apple-touch), `maskable-192/512.png`, `icon.svg` | Rasterised from `public/icon.svg` with `sharp` (maskable variants are padded with the brand blue so Android's mask never crops the mark). `src/app/manifest.ts` was removed so there is ONE manifest. |
| Head tags | `src/app/layout.tsx` | `manifest`, `appleWebApp.capable`, `apple-mobile-web-app-*`, `mobile-web-app-capable`, `theme-color` (light + dark), icon/apple-touch/shortcut links, `viewport-fit=cover` with `themeColor`. |
| Service worker | `public/sw.js` | **`GET /api/*` is never cached** (network-only, so live leads/notes/settings can never be stale); non-GET is untouched; navigations are network-first with the cached shell as an offline fallback; `/_next/static`, icons, manifest and fonts are cache-first with a background refresh. `SKIP_WAITING` message → `skipWaiting()`; version-scoped caches are pruned on activate. |
| Registration | `src/components/pwa/pwa-provider.tsx` (`PwaProvider` wraps the app in the root layout) | Registers `/sw.js` (`updateViaCache: "none"`), activates a waiting worker, and reloads **at most once** per session on `controllerchange` (ref + `sessionStorage` guard) → no reload loop. |
| Install UI | `InstallAppButton` | **Header:** compact 44px icon that appears only when `beforeinstallprompt` fires. **Profile drawer:** full-width "Install App" / "Add to Home Screen" row; when no native prompt is available it opens a step-by-step guide (Android Chrome ⋮ → Add to Home screen, iOS Safari Share → Add to Home Screen). Hidden when already running standalone. |
| Offline page | `src/app/offline/page.tsx` | Precached by the worker; only shown when a navigation fails offline. |

### Responsive pass (Android 9:16 first → tablet → laptop → desktop)
- **Root overflow guard** in `src/app/globals.css`: `html, body { overflow-x: hidden; overflow-x: clip; }` — page-level sideways scrolling is impossible, while `clip` keeps `position: sticky` toolbars working (`hidden` is the older-WebView fallback). Dense tables scroll inside their own containers (`DesktopTable` for the wide lg-only tables, `overflow-x-auto`/`.scroll-x` for the rest — verified: every `min-w-[900px+]` table sits in a scroll wrapper).
- **Safe areas**: `.pb-safe`, `.pb-safe-lg`, `.pt-safe`, `.px-safe`, `.bottom-safe` utilities; the mobile bottom nav uses `pb-safe` + `min-h-[52px]` rows, the main region reserves `calc(4.5rem + env(safe-area-inset-bottom))`, and the slide-over sidebar drawer scrolls with `pb-safe`.
- **Tap targets**: header sync + install buttons are `min-h-[44px] min-w-[44px]` on mobile and compact from `sm:` up; `.tap` / `.tap-sm` helpers are available for new controls.
- **Text**: `-webkit-text-size-adjust: 100%` stops Chrome from inflating text in landscape.
- **Verified per role**: 27 routes × 4 session roles (ADMIN · MANAGER · HR · AGENT) all answer `200` with no server error — including every hub and tab (`/lead-sheet?tab=research|pipeline`, `/announcements?tab=banners|notifications|files`, `/agents?tab=agents-hr|automation`, `/about?tab=about|sap|roadmap`, `/settings?tab=database-env|migrations|user-features|lead-features`), plus `My Leads` / `Open Lead`.

### API hardening (zero 405 / plain-text / 504)
- `methodNotAllowed(allow, verb)` in `src/lib/api.ts` answers a **structured JSON 200** (`{ ok:false, error, allow }` + `Allow` header) instead of Next's empty 405. It is now exported by **every** API route for the verbs it does not implement (42 route files auto-covered), and all 79 pre-existing explicit `405` JSON handlers were converted to the same shape.
- `/api/upload` returns `400` JSON for a non-multipart body (was a `500`), `/api/decision-notices` returns `422` for a missing id, and `/api/files/[id]` returns JSON `404` instead of plain-text "Not found" (binary responses are untouched).
- `/api/leads/export` intentionally answers CSV (a download), the one non-JSON route.
- **A full verb sweep** over all 84 route files (GET/POST/PUT/PATCH/DELETE, every declared and undeclared verb) reports **0** non-JSON responses, **0** 405s and **0** 5xx — the only non-JSON body is the CSV export.
- `internalOrigin()` in `src/lib/edge-bridge.ts` now treats empty/whitespace `INTERNAL_ORIGIN`, `CF_PAGES` (`CF_PAGES=""` is common) and `VERCEL` as **unset**, falls back to `http://127.0.0.1:$PORT`, and can never throw; `proxyToNode` guards `new URL(request.url)`.

### Full persistence (Supabase + Turso)
`POST /api/admin/sync-now?step=content&force=true` runs one idempotent DDL group (`app_versions+notify`, **28/28 statements OK**) that creates/updates — never drops — `app_versions`, `user_notification_preferences`, `database_connections`, the `pipeline_leads` workspace columns (`lead_close_amount`, `status_service`, `call_status`, `call_outcome`, `call_notes`, `last_activity_at`, `lead_status`, `pipeline_status`), `call_logs.call_outcome`, and seeds every `system_settings` key used by the design system and control centres (`agent_leads_layout_style`, `agent_open_lead_theme`, `agent_lead_field_order`, `agent_prospect_info_order`, `turso_offload_enabled`, `notification_role_matrix`, `about_content`, `role_menu_visibility`, `platform_pages_layout`, `nav_layout`) with `ON CONFLICT DO NOTHING`. Verified live: all 3 tables, all 7 lead/call columns and all 10 settings keys present after two consecutive runs. Audit rows continue to go straight to **Turso `turso_audit_logs`** via `@libsql/client/web` inside non-blocking, 4-second-capped try/catch blocks.

## Sidebar & the two consolidated announcement / team hubs

### Sidebar (7 items)
`Dashboard · Lead Management · Approvals Center · Lead Submissions · Agents & HR & Automation · Announcement Management · Admin Control Panel` (agents see their own set: `Dashboard · My Leads · Earnings · Profile & KYC · Announcement Management`).

| Hub | Route | Tabs (`?tab=`) | Modules rendered (unchanged) |
|---|---|---|---|
| **Announcement Management** | `/announcements` | `banners` · `notifications` · `files` | `BroadcastsPanel` · `NotificationsPage` (incl. its Settings/Preferences tab) · `FilesManager` |
| **Agents & HR & Automation** | `/agents` | `agents-hr` · `automation` | `TeamHub` (embedded) · `AutomationPanel` |

Removed from the sidebar: `Banners & Popups`, `Notifications`, `File Manager` (→ Announcement Management) and `Agents & HR`, `Automation / Cron` (→ Agents & HR & Automation). `Announcement Management` sits in the Agents-&-HR region (immediately after `Agents & HR & Automation`, which literally reuses the `/agents` nav slot), driven by the persisted `platform_pages_layout.order`.

**Every standalone route keeps working**: `/broadcasts`, `/notifications`, `/files`, `/automation`, `/agents`, `/announcements`, `/sap`, `/roadmap`, `/about`, `/lead-sheet`. Legacy bookmarks redirect instead of 404-ing: `/banners` → `/announcements?tab=banners`, `/file-manager` → `/announcements?tab=files`, `/announcement-management` → `/announcements`, `/cron` → `/agents?tab=automation`, `/agents-hr` → `/agents?tab=agents-hr`, `/agents-hub` → `/agents`.

### `/agents` deep-link compatibility
`/agents?tab=…` used to belong to the Team hub's inner tabs, and the `/commission`, `/agent-slabs`, `/audit-logs` and `/niches` redirects rely on it. The hub therefore maps:

| `?tab=` | Renders |
|---|---|
| `agents-hr` | Hub tab 1, inner Agents & HR tab `agents` |
| `automation` | Hub tab 2 (Automation / Cron) |
| `compensation` · `hierarchy` · `pages` · `niches` · `audit` · `agents` | Hub tab 1 **+** that inner Team-hub tab |

`TeamHub` gained an `embedded` mode (`embedded` + `onTabChange`): the hub owns the URL, so the Team hub no longer calls `router.replace("/agents?tab=…")` and can never overwrite the hub's own tab param. The hub mirrors the inner tab instead (`?tab=compensation`), which re-resolves to the same view on refresh.

### Role visibility (preserved per tab)
The Role Menu & Route Visibility Matrix gained **two hub rows** while every tab keeps **its own row under the same menu id**, so the stored `role_menu_visibility` JSON stays valid:

| Matrix row (id) | Label | Live roles |
|---|---|---|
| `announcements` | `Announcement Management` (hub) | ADMIN, HR, MANAGER |
| `broadcasts` | `Announcement Management · Banners & Popups` | ADMIN, HR, MANAGER (staff only, as before) |
| `notifications` | `Announcement Management · Notifications` | ADMIN, HR, MANAGER, AGENT (everyone, as before) |
| `files` | `Announcement Management · File Manager` | ADMIN, HR, MANAGER (staff only, as before) |
| `agents-hub` | `Agents & HR & Automation` (hub) | ADMIN, HR, MANAGER |
| `agents` | `Agents & HR & Automation · Agents & HR` | ADMIN, HR, MANAGER |
| `automation` | `Agents & HR & Automation · Automation / Cron` | ADMIN, HR, MANAGER |

`canSeeAnnouncementManagement()` / `canSeeAgentsHub()` (`src/lib/rbac.ts`) = *any tab row is open*; that single check drives `navForRole`, the client nav filter, the client route guard and the page guards (plus `*Hub()` variants that honour the hub row so a hub-only grant shows an explanatory panel rather than a redirect loop). The hub matrix rows use `/announcements` and `/agents-hub` as their hrefs, so they can never shadow the tab rows during path→menu matching. `agents-hub` aliases: `agents_hub`, `agents_hr_automation`; `announcements` aliases: `announcement_management`; `banners`/`banners_popups` → `broadcasts`; `file_manager` → `files`; `cron`/`automation_cron` → `automation`. The legacy `announcements → broadcasts` alias was removed so the new canonical id is not hijacked.

Verified live: **ADMIN/HR** → Announcement Management with 3 tabs and Agents & HR & Automation with 2 tabs; **AGENT** → Announcement Management with only the Notifications tab, `/agents` still `307 → /agent`. Menu/layout writes are audited to **Turso** as `MENU_VISIBILITY_UPDATED` from a **non-blocking, 4-second-capped** call; no destructive DB change (ids unchanged, additive rows only).

## Sidebar & the Lead Management hub (`/lead-sheet`)

### Sidebar clean-up
The left sidebar now carries **one lead entry**: the item that used to be *Lead Sheet* is renamed **`Lead Management`** and stays in exactly the same place. Removed from the sidebar (they live inside hubs now):

| Removed from the sidebar | Where it lives now |
|---|---|
| `Roadmap`, `SAP` | **About & Changelog** hub above Logout (`/about?tab=sap|roadmap`) |
| `Research and Assign to SYS` | Tab 1 of **Lead Management** |
| `Lead Pipeline` | Tab 3 of **Lead Management** |
| `About` (earlier) | the **About & Changelog** badge above Logout |

Standalone routes keep working: `/sap`, `/roadmap`, `/research`, `/pipeline`, `/lead-sheet` all still render. Legacy bookmarks redirect instead of 404-ing: `/lead-pipeline` → `/lead-sheet?tab=pipeline`, `/lead-management` → `/lead-sheet`, `/leadsheet` → `/lead-sheet`.

### The 3-tab hub
`/lead-sheet` renders a tab bar — **Research & Assign to SYS · Lead Sheet · Lead Pipeline** — synced with `?tab=research|sheet|pipeline` (resolved **server-side** so refresh/deep-link paints the right tab; the pipeline's Kanban/Table switch keeps the tab in the URL via `?tab=pipeline&view=table`). Each tab mounts the **exact existing module** untouched (`ResearchWorkspace`, `LeadSheet`, `PipelineBoard` / `LeadPipeline` + `PipelineViewSwitch`), so filters, actions and layout are unchanged.

### Per-tab role visibility (preserved, not widened)
The matrix gained a dedicated **Lead Management** hub row that replaces *Lead Sheet* as the top-level entry, while each tab keeps **its own row** under the same menu ids as before — so the stored `role_menu_visibility` JSON stays valid:

| Matrix row (id) | Label | Default / live roles |
|---|---|---|
| `lead-management` | `Lead Management` | staff (`ADMIN, HR, MANAGER` in the live DB) |
| `research` | `Lead Management · Research & Assign to SYS` | staff — `ADMIN, HR, MANAGER` (also staff-only in the hub, mirroring the standalone page) |
| `lead-sheet` | `Lead Management · Lead Sheet` | unchanged (`ADMIN` in the live DB) |
| `pipeline` | `Lead Management · Lead Pipeline` | staff — `ADMIN, HR, MANAGER` |

`canSeeLeadManagement()` (`src/lib/rbac.ts`) = **at least one tab row is open**; that single check drives `navForRole()`, the client nav filter, the client route guard and the page guard, so the sidebar item and the page can never disagree (no dead menu clicks). `canSeeLeadManagementHub()` additionally honours the `lead-management` row: if the hub row is granted but no tab is, the page renders an explanatory panel instead of bouncing. `MENU_KEY_ALIASES` maps `lead-management` / `lead_management` / `lead_hub` … onto the hub row and `leadsheet` / `lead_sheet` onto the Lead Sheet tab.

Verified live: **ADMIN** sees all 3 tabs; **HR** sees Research + Pipeline (the Lead Sheet tab stays ADMIN-only); an **AGENT** sees no Lead Management item and `/lead-sheet` → `307 /agent`; `/research` and `/pipeline` remain staff-only; `/sap`, `/roadmap`, `/about` still resolve for every role.

Every menu/visibility settings write is audited to **Turso `turso_audit_logs`** as `MENU_VISIBILITY_UPDATED` from a **non-blocking, 4-second-capped** call in `/api/settings/system` — a slow Turso can never delay or fail the Supabase save. No destructive DB change was made (ids unchanged; `role_menu_visibility` only gained explicit per-tab rows).

## `/about` — 3-tab hub (About · SAP · Roadmap)

`About` is **no longer a main sidebar item**. The only way in is the **`About & Changelog`** badge pinned above the **Logout** button in the sidebar footer (it shows the active published version, e.g. `v2.4.0`, and links to `/about`). The `about` entry stays in the role-menu matrix so the route stays gateable and shows up in "Preview as Role"; the header breadcrumb names the page explicitly.

`/about` is a three-tab hub synced with `?tab=about|sap|roadmap` (the tab is resolved **on the server** so refresh/deep-link renders the right tab immediately):

| Tab | Content |
|---|---|
| **About** | Platform overview & mission (Admin-editable, Draft/Published), system-info summary, **App Version & Changelog** — an admin-only **`+ Add Version`** button + inline form (version number, release title, type, date, summary, dynamic change rows tagged Added/Fixed/Improved/Security, **Save draft** / **Publish version**), plus every saved version (drafts for Admin, published for all roles) in a chronological, collapsible, type-filterable changelog with per-row Publish/Move-to-draft, Edit and Delete for Admins. |
| **SAP** | The exact existing `SapPage` component — overview, role-based SAP, rules & regulations, acknowledgements, audit history, Admin editor. |
| **Roadmap** | The exact existing `RoadmapPage` component — items, statuses, comments, requester/admin controls. |

The standalone `/sap` and `/roadmap` routes are untouched and keep working. Both APIs (`/api/sap`, `/api/roadmap`) accept any signed-in role, so the tabs work for agents too.

### Versions API
`/api/about/versions` (used by `/about`) and `/api/admin/versions` (used by the Admin Control Panel) are the same implementation: `GET POST PUT PATCH DELETE OPTIONS` — all JSON, **4s deadline** per request (a timeout answers `200 {ok:false, timeout:true}` instead of a 504), and every create/edit/publish/unpublish/delete writes an `APP_VERSION_*` row directly to **Turso `turso_audit_logs`** inside a non-blocking try/catch. `app_versions` is created idempotently (`CREATE TABLE IF NOT EXISTS`) by the bootstrap DDL and by the `content` SQL group inside `/api/admin/sync-now` — zero destructive `DROP`s.

Publishing a version immediately flips `flags.appVersion` (the sidebar badge) because the settings/version caches are invalidated on write.

### Schema health & seed hardening
- `schemaHealth()` (`src/lib/schema-health.ts`) never throws and never hangs: every probe (information_schema.columns, pg_trigger, system_settings, Turso schema + row counts) is wrapped in a `safeProbe` with a **4s deadline** and its own try/catch, so one missing table degrades that row instead of rejecting the whole check. `allSynced` is only true when all probes succeeded.
- Non-GET verbs on `/api/admin/schema-health` answer a JSON explanation with HTTP 200 instead of a 405.
- `ensureSeed()` (`src/lib/seed.ts`) is a memoised no-op: one shared in-flight bootstrap per process, an **8s deadline**, fail-open error handling — it can never turn a request into a 504. It inserts no rows (mock data generation is disabled).

## App versions, `/about`, and the notification control centre

### App Version Manager & changelog
`Admin Control Panel → User Features → App Version & Release History` (ADMIN only) publishes releases into the `app_versions` table: version number (`v2.4.0`), title, type (`Major` / `Minor` / `Patch` / `Hotfix`), date, summary and a tagged change list (`Added` / `Fixed` / `Improved` / `Security`), each entry toggled **Draft / Published**, editable and deletable. The newest **published** version is the *active* one: it drives the sidebar **version badge** (`flags.appVersion`, cached 30s) and the changelog. Every publish / edit / delete writes an `APP_VERSION_*` row straight to **`turso_audit_logs`**. Route: `/api/admin/versions` (`GET POST PUT PATCH DELETE OPTIONS`).

### `/about` — SAP-style reader (every role)
New `About` menu item (`/about`, defaults to EVERYONE in the menu matrix, gated by `requireMenuAccess("about")`). The page shows the platform overview & mission (Admin-editable, **Draft / Published** in `system_settings.about_content`), a system-info summary (app name, active version, last updated, active modules, support link, sync state) and the complete version history — collapsible releases, filterable by type (`All / Major / Minor / Patch / Hotfix`), every change tagged and timestamped. Admins get an in-page edit mode (mission, sections, support link/email, tagline, draft/publish). API: `/api/about` (`GET PATCH PUT OPTIONS`).

### Master Notifications, Popups & Banners control centre
`Admin Control Panel → User Features` renders a matrix over **20 features** — the 12 notification event categories (lead assigned/reassigned, returned to research, status & call notes, payment approval, replacement/correction requests, history access, lead error reports, cron runs, roadmap, SAP, helpdesk, commission/payouts) and the 8 popup/banner channels (Strict Lock, Management Lock, Dismissible Popups, Site Banners, Maintenance/Holiday/Greeting, In-App Toasts, Header Bell, Sound/Badge). Every row has a **Global master switch** and **per-role checkboxes** for `Super Admin · Sales Manager · HR Manager · Team Lead · Agent`. Stored in `system_settings.notification_role_matrix`, audited to Turso.

**Delivery rule (enforced server-side):** `Global ON AND Role enabled AND User preference ON` — except *critical* channels (Strict Lock, Management Lock, Maintenance popup) which ignore user preferences. Implementation: `src/lib/notification-matrix.ts` (`resolveDelivery`, `isFeatureEnabledForRole`), applied in `GET /api/notifications` (filters rows by the feature mapped from `type`/`title`, returns `bellEnabled` + `suppressed`), the broadcasts pipeline (locks/banners/dismissible popups) and the maintenance gate.

**Individual user preferences:** `/notifications → Settings` tab lists only the features the Admin allows for that user's role (the matrix is the ceiling; blocked ones are shown read-only) and saves personal ON/OFF switches to `user_notification_preferences` (unique per `user_id`). Critical channels render locked ON. API: `/api/notifications/preferences` (`GET PATCH PUT OPTIONS`).

**Idempotent schema** (`CREATE TABLE IF NOT EXISTS` / `ALTER TABLE … ADD COLUMN IF NOT EXISTS`, no `DROP`): `app_versions`, `user_notification_preferences` (+ `user_notification_prefs_user_uq`), plus `about_content` and `notification_role_matrix` settings rows — applied by `src/db/bootstrap-sql.ts` **and** by a dedicated `content` SQL group inside `/api/admin/sync-now`.

**Companion-shape tolerance:** the live `about_content` and `notification_role_matrix` rows may be written by another writer using a `{ published, draft }` layout or `{ ROLE: boolean }` role maps and shorter feature ids; both parsers accept either shape and map it onto the canonical model, so `/about` and the matrix always read complete data.

## Admin Control Panel — 4 tabs (`/settings`)

The panel is split into four URL-remembered tabs (`?tab=database-env|migrations|user-features|lead-features`). The tab is resolved on the **server** (no flash on refresh) and updated with `history.replaceState` when switching.

| Tab | Contents |
|---|---|
| **DATABASE & ENV** | Supabase & Environment Sync Status (Sync Now = `POST /api/admin/sync-now`, safe `GET` status check, 4s/15s proxy timeouts, `Promise.allSettled` inside the Node handler). **Turso Storage Offload & Migration** with an explicit Enable/Disable switch (`system_settings.turso_offload_enabled`). Database schema & table health: active connection, connection issues, live Supabase connection, Backblaze B2, live table verification (names + row counts), loaded environment variables (masked, Configured/Missing badges). |
| **Databases & Migrations** | Multi-database registry (`database_connections`): add / edit / delete profiles (nickname, engine, URL or env-key reference, token, notes) with **Test Connection** (live latency + server version) — credentials are stored server-side and only the host + a masked token suffix are ever returned. `FROM → TO` selectors, live **table inspector** (checkbox + select all/deselect all, rows, columns, size, "exists in TO" badge), **Preview Migration** (schema match / missing columns / row counts) and **Migrate Selected Tables →** (chunked, idempotent, non-destructive; per-table progress, log, Turso audit event). |
| **User Features** | Auto-Sync & Module Sync Matrix, Feature switches, Niches filter visibility by role, Lead Sheet Editing Controls, Session & Activity Timer by role, Role Menu & Route Visibility Matrix (30 routes), Daily click quota & Lead status display, Site popup (maintenance / holiday / greeting). |
| **Lead Features** | My Leads Layout & Theme (25 styles + live preview), Open Lead Theme & Style (10 themes + live preview), Lead Field Order & Prospect Info Builder (drag-and-drop for the 15 lead fields **and** the 17 Prospect info fields), Agent Audit History + Role Field Visibility Matrix, Preview as Role. |

### Databases & Migrations API

| Route | Verbs | Purpose |
|---|---|---|
| `/api/admin/databases` | `GET` `POST` `PUT` `PATCH` `DELETE` `OPTIONS` | Registry CRUD. GET seeds the live environment once (Supabase from `DATABASE_URL`, Turso from `TURSO_DATABASE_URL`) so 2+ databases exist immediately. Blank URL/token/env-key on update = keep the stored credential. |
| `/api/admin/databases/test` | `GET` `POST` | Live probe (`select version()` / `select sqlite_version()`), 8s deadline, returns latency + error only — never credentials. |
| `/api/admin/migrations` | `GET` `POST` `PUT` | `GET ?from&to` = table inspector; `POST {op:"preview"}` = schema diff; `POST {op:"run", table, offset, limit}` = copy one chunk (≤500 rows) so every request stays far below gateway timeouts. |

Migration engine (`src/lib/multi-db.ts`): PostgreSQL via `pg`, Turso via **`@libsql/client/web` only**. Reading is engine-agnostic; writing creates the target table when missing (carrying the source **primary key**, which is what makes re-runs a no-op), copies only the columns present in **both** databases, and inserts with `ON CONFLICT DO NOTHING` (Postgres) / `INSERT OR IGNORE` (Turso). Values are coerced per target type (Date → ISO, boolean ↔ 0/1, JSON → text, bytea ↔ BLOB). Every table copy writes a `DB_TABLE_MIGRATED` row directly to `turso_audit_logs`.

**Turso offload switch:** `tursoOffloadEnabled()` (`src/lib/turso-gate.ts`, 5s cache) gates every Node-side audit writer (`api.audit`, profile activity, admin audit). OFF = writers return without touching Turso and without throwing, so Supabase saves are never blocked. Verified live: with the switch OFF a settings write added 0 Turso rows; after re-enabling, +1.

## Support & Approvals enhancements

- **Tickets (Support & Requests)** — Delete is available **only once a ticket is resolved/closed** (`RESOLVED`/`REJECTED`), for the ticket owner or Admin/HR/Manager (enforced server-side with 409 otherwise, in the list and in the thread). **Admin & Management** get a per-ticket status dropdown in the list and an instant-apply status dropdown in the thread (agents never see either; `PATCH /api/tickets` remains staff-only). Attachment cards no longer render **Open/Save** buttons — files auto-upload on pick/paste and preview inline. Header shows a **Completed X / Y requests** counter with progress bar.
- **Approvals Center** — Header shows **Completed X / Y requests** (Approved+Rejected across all queues). Every sub-tab (**Deals, Payouts, Corrections, Lead Requests, Replace Leads, History Access**) has dynamic status indicators (pending amber dot + `completed/total` chip on the tab, Pending/Approved/Rejected counts + completed bar inside) and a **Pending/Approved/Rejected dropdown on every item**, decided ones included. Status changes are real-time: the decision APIs accept a direct `status` target and apply/reverse side effects (deal wallet credits, payout wallet moves, lead (re)assignment) instead of the old one-way "already reviewed" lock.

## Requested schema (applied to live Supabase)

`supabase/requested-schema.sql` applies the requested tables additively (idempotent, already run against the live project and also wired into `src/db/bootstrap-sql.ts` so fresh databases self-provision the same way):

- **System Settings** — the app stores settings as key/value rows in `system_settings` (not a wide table), so the requested wide row maps to: `click_quota_enabled`, `daily_click_quota=50` (**new** — per-agent quota falls back to this in `src/lib/activity-tracking.ts`), `secure_link_enabled` (hover URL concealment), `security_guard_enabled` (banking security), `live_activity_enabled`, `popup_enabled/title/message` (maintenance popup; `maintenance_*` aliases are kept in sync on write), and `lead_status_display_mode` (**new**, default `'dropdown'` — Admin Control Panel → "Lead status display — My Leads" toggles how statuses appear on the agent **My Leads** view: the fixed status pill tabs and status counter cards were removed from the top of My Leads and replaced by this Admin-controlled filter; `buttons` shows inline pills with counts, `dropdown` shows one clean select, also applied to the lead popup status picker and Lead Sheet filter; agents pick changes up dynamically within ~20s via feature-flag polling, no reload). A `system_settings_singleton` view exposes the exact requested wide, `id=1` shape. Seeds use `ON CONFLICT DO NOTHING`, so existing Admin choices are never overwritten.
- **Niches** — seeded `Real Estate, Digital Marketing, Healthcare, Restaurants, Local Services` (with required `slug`/`color`) on conflict of slug.
- **Leads** — `lead_code VARCHAR(50)`, `rating DECIMAL(3,2)`, defaults `call_status='Pending'`, `lead_status='New'` (app writes canonical statuses explicitly; defaults serve external SQL inserts).
- **Tickets / Ticket Messages** — `idx_tickets_status` added; `ticket_messages` gained `sender_id`/`message` alias columns, a `ticket_id → tickets(id) ON DELETE CASCADE` FK, and a sync trigger so writes via either column naming work.
- **Approvals** — existing companion table gained `type`, `requester_id`, `details`, `amount` (+ `idx_approvals_type_status`); status stays the canonical `PENDING/APPROVED/REJECTED` enum.
- **Performance indexes** — `idx_leads_agent`, `idx_leads_niche`, `idx_leads_status`, `idx_tickets_user`, `idx_tickets_status`, `idx_approvals_type_status` all present (verified live).

## Changes made while loading this clone into this sandbox

1. **Cloned `https://github.com/digitalh21/OP-B-Agents-for-Vercel-Test.git`** into the Next.js + Postgres template and installed the repo's own dependencies (Radix UI, lucide-react, sonner, tailwind-merge, clsx, class-variance-authority, tsx, @libsql/client), dropping the template's stale `package-lock.json`.
2. **Switched the 17 remaining `export const runtime = "edge"` route handlers to `nodejs`.** They proxy to the Node bridges, and the app uses the Node `pg` Pool, which this self-hosted `next start` server provides.
3. **Configured the sandbox environment** — local `DATABASE_URL`, a 48-character `AUTH_SECRET`, `PGPOOL_MAX=10` (see the table above). No Supabase/B2 secrets are required.
4. **Fixed fresh-database self-provisioning.** `ensureTables()` split `BOOTSTRAP_SQL` and ran the statements in file order, but three `ALTER TABLE ... ADD COLUMN` statements (`broadcast_templates.theme`, `broadcast_templates.type`, `broadcast_schedules.completed_at`) are authored *before* the `CREATE TABLE` they target, so a blank Postgres aborted with `relation "broadcast_templates" does not exist`. The runner now executes every `CREATE TABLE` first and the rest in authored order (the DDL declares no foreign keys, so this is safe and stays idempotent).
5. **Closed the last schema gap** — added the missing `sap_policies.status` column to the bootstrap DDL.
6. **Aligned constraint and type names with `src/db/schema.ts`** so the database matches the Drizzle model: auto-named unique constraints are renamed to Drizzle's convention (`leads_lead_code_unique`, `profiles_user_id_unique`), the four declared enum types (`approval_status`, `lead_status`, `transaction_type`, `user_role`) are created, and the three enum-backed columns (`approvals.status`, `pipeline_leads.is_access_approved`, `transactions.type`) are cast from `text` to their enum types (guarded; `wallet_transactions` is dropped/recreated around the cast).
   Note: **`npx drizzle-kit push` is not safe for this project** — the runtime DDL deliberately carries companion objects the schema file does not model (`agent_quotas`, extra indexes/columns, five views), so a push would `DROP` them. Provisioning is done by the app itself via `ensureTables()`.
7. **Verified end to end** — `npx tsx src/db/seed.ts` provisions all 54 tables, 5 views and the 4 demo accounts; a column-level diff of `src/db/schema.ts` against the live `information_schema` reports **0 missing tables, 0 missing columns**; `next typegen`, `tsc --noEmit` (0 errors) and `next build` pass; `/api/health` returns `ok: true` with `database.status = "up"`; admin and agent logins plus 40+ page/API routes return 200 with no server-side errors.

## Build resolution: why `next.config.ts` pins the `@/` aliases

Symptom (Cloudflare Pages, Next 16 + `@cloudflare/next-on-pages`):

```
Module not found: Can't resolve '@/lib/edge-bridge'   (×745)
```

`next-on-pages` does not call `next build`; it calls `vercel build`, and the Vercel
builder runs Next from its own copy of the project. Next 16 defaults to **Turbopack**,
and Turbopack only resolves modules **inside its inferred project root** ("Files
outside of the project root are not resolved" — nextjs.org turbopack docs). With an
empty `next.config.ts`, the tsconfig `"paths": { "@/*": ["./src/*"] }` mapping was the
*only* alias in the repo, so as soon as the inferred root no longer matched `src/`
every `@/…` specifier failed at once — 745 of them, one per import site. Locally the
same tree built fine, because there the root inference is correct.

Fix, in defence order:

| layer | file | what it guarantees |
| --- | --- | --- |
| `turbopack.root` | `next.config.ts` | absolute root derived from the config's own location, so a relocated build sandbox cannot change it |
| `turbopack.resolveAlias` | `next.config.ts` | `@`, `@/*` and every group (`@/app`, `@/components`, `@/db`, `@/lib`, `@/types`, `@/utils`) + wildcard form, so Turbopack never needs to parse tsconfig at all |
| tsconfig `paths` | `tsconfig.json` | still used by `tsc --noEmit`, editors and the webpack path |
| `next build --webpack` | `package.json` → `build` | webpack has always honoured tsconfig paths from any cwd; `vercel.json` sets `buildCommand` so this script is the one the Vercel/next-on-pages build actually runs |
| `npm run build:turbo` | `package.json` | keeps the Turbopack path tested (`next build`) so both bundlers stay green |

There is intentionally **no `webpack()` function** in `next.config.ts`: on Next 16 a
custom webpack key makes a plain `next build` fail outright, and aliases are already
expressed declaratively for both bundlers.

Route-handler export hygiene: `route.ts` files may export only HTTP verbs and the
documented segment config. Five `/api/internal/pg/**` workers re-exported constants
(`TICKET_CATEGORIES`, `ERROR_CATEGORIES`, `STAGE_KEYS`, `SCHEDULE_STEP_STATUSES`,
and the automation types in `daily-cleanup`) which a *cold* `next build` rejects during
its type-check step — they are now module-local (nothing imported them).

Check before pushing:

```bash
node scripts/verify-imports.mjs      # 398 files, every @/ + relative import resolves, case-exact
node scripts/verify-edge.mjs         # Cloudflare Pages edge-runtime pre-flight
rm -rf .next && npm run build        # webpack, from scratch
rm -rf .next && npm run build:turbo  # turbopack, from scratch
```

## Cloudflare Pages: what `npm run build` actually does

`npm run build` → `node scripts/cloudflare-build.mjs --webpack`. The wrapper self-detects
the host from `CF_PAGES`, which Cloudflare Pages exports automatically:

| host | `src/app/api/internal/**` workers | aliases |
| --- | --- | --- |
| **Cloudflare Pages** (`CF_PAGES=1`) | **parked** to `.cf-parked-internal` for the duration of the build, so the Pages bundle contains only the 131 Edge routes (the proxies reach them via `INTERNAL_ORIGIN`) | tsconfig paths + webpack + turbopack |
| **Vercel / `next start` / CI** | kept in the build — all 76 Node routes exist and serve Postgres | same |

The directory is always restored, including on build failure and on SIGINT/SIGTERM, and
the wrapper refuses to start if a stale `.cf-parked-internal` exists, so an interrupted
build can never lose source files. `.cf-parked-internal/`, `.vercel/` and `.wrangler/` are
gitignored.

Two Next-16 specifics were required for the archived `@cloudflare/next-on-pages@1`
(documented for Next 13/14) to accept the output:

1. **`src/app/not-found.tsx` exists and carries no `export const dynamic`.** Next
   synthesises a `/_not-found` route whose `.vc-config.json` reports
   `runtime: nodejs26.x` regardless of segment config; next-on-pages tolerates it only
   when a prerender fallback (`/404.html`) exists. Any dynamic API above it suppressed
   that fallback and failed the whole deploy — including the old root-layout
   `getSettings()` read, which is why the toast theme now hydrates from
   `localStorage["ags-toast-style"]` (written by the in-app flag poll) instead of the
   server render.
2. **Workers are excluded by file movement, not by `pageExtensions`.** With
   `pageExtensions: ["ts","tsx"]` Next still emitted half-registered server artifacts for
   `route.worker.ts` files and Vercel's tracer aborted on a missing
   `route_client-reference-manifest.js`.

### Verify locally

```bash
node scripts/verify-imports.mjs      # @/ + relative imports resolve, case-exact
node scripts/verify-edge.mjs         # edge-runtime pre-flight
npm run build                        # Node-capable target: workers included (76 routes)
CF_PAGES=1 npm run build:cloudflare   # Pages target: workers parked (0 internal routes)
CF_PAGES=1 npx @cloudflare/next-on-pages@1   # full Pages pipeline
```

Last run of the full pipeline: `Generated .vercel/output/static/_worker.js/index.js ·
Build completed in 39.66s` with **no** "not configured to run with the Edge Runtime" error.
If a future Next release stops tolerating `/_not-found`, move the Pages target to
`@opennextjs/cloudflare` (Workers + `nodejs_compat`), which is Cloudflare's current
recommendation and also removes the need to park the Node workers at all.

## Null-safe payloads (`Cannot read properties of null (reading 'error')`)

That crash was structural, not a stray missing `?`: `safeJson()` returned **`null`** for an
empty body, and 178 call sites across `src/app/api/**`, `src/lib/**` and `src/components/**`
then read `payload.error` / `payload.rows`. Empty and HTML bodies are routine in the
Edge → Node chain (gateway 502 HTML, an ingress that strips the body, a parked
`/api/internal/**` worker returning 404 HTML, an aborted hop), so the contract is now
enforced in four places:

1. **`src/lib/safe-json.ts`** — `safeJson()` never throws and never returns `null`: valid
   object/array passes through, a scalar is wrapped as `{ data }`, an empty ok body becomes
   `{}`, and any non-ok/HTML/empty case becomes
   `{ ok: false, status, error: "HTTP 502: …" }`. Added `safeJsonArray()`, `asJsonObject()`,
   `errorText()` and `jsonErrorPayload()`.
2. **`src/lib/edge-bridge.ts`** — `proxyToNode()` runs every upstream answer through
   `ensureJsonBody()`: a non-JSON content type is replaced by a JSON error that *keeps the
   upstream status* and names the cause (a 404 on `/api/internal/**` explicitly tells you to
   set `INTERNAL_ORIGIN` on Pages). 204/205/304 and redirects pass through, because bodies
   are illegal there. `bridgeOp()` uses `errorText()` instead of `json.error`.
3. **`src/lib/api.ts`** — `ok(null)` / `ok(undefined)` serialise to `{ ok: true }` instead of
   a bare `null`; `fail()`, `handleError()` and `methodNotAllowed()` already answered JSON
   only. Six plain-text route failures (`new Response("Unauthorized", { status: 401 })` in
   `/api/files/[id]`, the B2/stream branches and the cron/audit 405 paths) became
   `Response.json({ ok: false, error })`, and 11 remaining raw `res.json()` reads plus 15
   `.then(r => r.json())` forms became `safeJson()`, with 158 payload `.error`/`.message`
   reads optional-chained.
4. **`scripts/verify-null-safety.mjs`** — fails the check on any raw response `.json()`
   (request-body parsing is exempt), any text error body, any `Response.json(null)`, any
   unguarded `json.error`, and if the safe-json contract regresses to returning `null`.
   Wired into `npm run verify:cloudflare`.

Proven by failure injection, not just by reading code — a Node worker that is unreachable or
answers HTML now yields JSON instead of a null body:

```
INTERNAL_ORIGIN=http://127.0.0.1:9      → 503 application/json
  {"ok":false,"error":"…could not be reached: fetch failed","status":503,"path":"/api/internal/pg/leads"}
INTERNAL_ORIGIN=https://example.com     → 404 application/json   (upstream returns text/html)
  {"ok":false,"error":"The Node worker route /api/internal/pg/leads is not deployed on this host. …",
   "status":404,"path":"/api/internal/pg/leads","upstreamType":"text/html; charset=utf-8"}
```

## Request amplification on Cloudflare Pages (20-40 requests per refresh)

Measured against `op-b-agents-test-recover.pages.dev`. Four compounding causes, all in
this repo:

1. **~20 `setInterval` pollers mount with the shell** — AppShell notifications (15s),
   TWO separate `/api/agent/track-time` loops (5s each), request-counts, feature flags,
   decision notices (25s), broadcasts (30s), ticket thread (10s), auto-sync badge
   (>=10s) which additionally re-fires every subscribed module through the
   `ags-autosync` event.
2. **Each one is an Edge route that proxies to a Node worker** (`/api/internal/pg/*`), so
   one browser request costs two Pages requests — and on Pages those workers are parked,
   so the proxy also pays a 404 round trip and, with no `INTERNAL_ORIGIN`, every poll
   repeats that failure forever.
3. **Nav prefetching**: `SecureLink` called `router.prefetch(href)` and App Router also
   prefetches in-viewport links, so 15-20 sidebar items × (1 page render + its bridge
   calls) = tens of requests for a single page view.
4. **Nothing deduplicated, no retry ceiling, no stop condition** — an unauthenticated tab
   kept polling, and each 401 produced more work.

### The guard (`src/lib/client-guard.ts`)

Installed once from the root `PwaProvider`, scoped to `/api/` paths only (Next's own
RSC/asset traffic is passed straight through):

* **dedupe** — identical concurrent GETs share a single network request;
* **cache** — initial-load GETs are reused for 4s (`cacheMs` per call, opt-in
  `revalidate`), follow-up waves are served from cache;
* **max 1 retry** — only for idempotent GETs that fail with a network error or 5xx;
  never for POST/PATCH/PUT/DELETE (a retried write could double-insert), never for
  401/403;
* **auth circuit** — the first 401/403 (or 3 consecutive 5xx) opens a circuit that
  answers every further `/api/` poll locally with `401 { paused: true }` and fires
  `ags-auth-lost`; a successful `POST /api/auth/login` or `/api/auth/impersonate`
  closes it again (the login form uses `router.replace` + `router.refresh`, so module
  state survives the sign-in — without that rule a recovered session would stay blocked);
* **`startPoll()`** replaces raw network `setInterval`s with a single-flight scheduler:
  clamped to >=5s, pauses on `document.hidden`, pauses while the circuit is open, jitters
  so a mount storm does not align every timer on one tick, and suspends itself after 3
  consecutive failures. Applied to notifications, request-counts, feature flags,
  decision notices, broadcasts, ticket thread, auto-sync stamp, agent console,
  activity tracker; the AppShell auto-sync beat is gated on the circuit too.
* SSR side: `src/lib/edge-page.ts` now shares one in-flight bridge call per
  `(fn, args)` inside a render, so a layout + page asking for the same payload pays one
  Edge → Node request instead of two.
* `SecureLink` prefetch is **opt-in** now (`prefetch` must be passed explicitly).

### Proof

`npm run verify:cloudflare` runs four suites; the client-guard suite
(`scripts/verify-client-guard.mts`) asserts behaviour, not intentions — **13/13 pass**:

```
PASS  dedupe concurrent GET             1 network call for 8 concurrent identical GETs (was 8)
PASS  cache sequential GETs             1 call for 3 sequential identical GETs within TTL
PASS  POST not cached                   3 calls — writes still reach the server
PASS  max 1 retry (GET, network error)  2 attempts (1 + 1 retry)
PASS  no retry for POST                 1 attempt — a retried write could double-insert
PASS  5xx capped at 1 retry             retries per request = 0
PASS  401 stops background polling      0 extra requests for 12 polls after a 401
PASS  startPoll single-flight           0 overlapping ticks
PASS  startPoll pauses when tab hidden  0 calls while document.hidden
PASS  mount storm collapses             6 calls for 21 concurrent component fetches (was 21)
PASS  follow-up wave served from cache  0 calls for a full repeat wave inside the TTL
PASS  expired session silences 30 ticks 29/30 silenced after a 401 — no retry storm
PASS  successful login re-opens circuit next GET reaches the server after login
```

Set `INTERNAL_ORIGIN` on the Pages project to the Node (Vercel) deployment of this repo —
otherwise every parked-worker proxy fails on each poll and the circuit is what keeps the
spike from reappearing.

## Zero-Vercel on Cloudflare

### What runs where

| layer | Cloudflare Pages (next-on-pages) | Cloudflare Workers (OpenNext) |
| --- | --- | --- |
| pages, layouts, `/api/**` edge handlers | ✅ Edge | ✅ |
| `/api/internal/**` Postgres workers | ❌ cannot exist on Pages (no TCP in an Edge isolate) → parked, reached via `INTERNAL_ORIGIN` | ✅ run in-process on `nodejs_compat` + **Hyperdrive** |
| `INTERNAL_ORIGIN` | required for writes | **not used at all** |
| refresh traffic | local-first cache (below) | local-first cache |

`src/db/index.ts` now prefers `HYPERDRIVE_CONNECTION_STRING` when the binding exists and
falls back to `DATABASE_URL` / `SUPABASE_DB_URL` everywhere else, so the same code base runs
on Vercel, on `next start`, and on Workers with no conditional application code.

```bash
npm i -D @opennextjs/cloudflare wrangler
npx opennextjs-cloudflare build && npx wrangler deploy   # wrangler.jsonc + open-next.config.ts
```

### Local-first caching (`src/lib/local-cache.ts`)

A refresh no longer costs 20-50 requests: app data, settings, feature configs and lists are
mirrored in **IndexedDB with a localStorage mirror for small hot payloads**, keyed by
`module::viewer`. `FeatureFlagsProvider` hydrates from that mirror and — driven by the
Admin-set policy — registers **no timer at all** for the shipped default ("Manual / On
Action"), which alone removes the 20 s flag poll. Writes (clicks, submissions, manual Sync,
scheduled delta) are the only things that reach Workers/Postgres.

Delta sync sends `updatedSince=<last_synced_at watermark>`; the response is merged by id into
the cached list (`mergeDelta`) and the watermark only moves forward, so stale server data can
never rewind it.

### Admin Control Panel → DATABASE & ENV → "Cache & Load Scheduler"

Rendered directly below **Loaded environment variables (n)**, at the bottom of the tab:

* master switch for local-first caching,
* **Schedule for Load**: Manual / On Action, 5m, 15m, 1h, Daily (global default + per module),
* per-module checkboxes: **Cache locally**, **Delta only**,
* **per-role** grid (ADMIN / HR / MANAGER / AGENT × module) and **per-user** overrides,
* **Sync New Changes Only** — one delta pass across every cached module, reporting modules
  touched and changed rows fetched,
* "Mirrored in this browser" inventory (module, bucket, rows, age) with Refresh / Clear.

Persisted to `system_settings.cache_load_scheduler` (idempotent seed in `bootstrap-sql.ts`,
shape-validated in `/api/settings/system`) and delivered with the other public flags, so it
costs no extra request.

### Agents & HR & Automation → "Admin Panel Tree"

A new tab immediately after **Org Hierarchy & Tree**, drawn in the same rail-and-card tree
language. It lists the four Admin Control Panel tabs — `DATABASE & ENV`, `Databases &
Migrations`, `User Features`, `Lead Features` — and the 18 widgets inside them.

* drag a widget card onto another tab, or onto a position inside a tab, to move it,
* ↑/↓ per widget and per tab (keyboard-reachable, works where HTML5 DnD is awkward),
* 👁 show/hide a widget, Reset restores the shipped layout,
* Save writes `system_settings.admin_widget_tree` and broadcasts `ags-widget-tree-saved`;
  the panel re-orders its tabs and re-applies widget order/visibility **live**, no reload.

A malformed or partial stored tree is repaired by `normalizeTree` (unknown ids/tabs dropped,
new widgets appended, orders compacted) rather than breaking the panel.

Verify: `npx tsx scripts/verify-local-first.mts` → 28/28 (tree ops, policy precedence,
manual-never-polls, delta merge, watermark monotonicity, and the wiring itself).

## Production 500 on Cloudflare Pages — fixed, and Supabase is now the Edge data tier

Two distinct defects, both reproduced locally by building in Pages mode (`CF_PAGES=1
npm run build`, which parks `/api/internal/**`) and running that build:

### 1. `/login ⇄ /dashboard` 307 loop
`src/app/login/page.tsx` redirected whenever **`AUTH_BYPASS_ROLE` was set** — based on
configuration, without ever resolving an identity. On Pages the bypass identity could not be
resolved (its only source was the parked Postgres worker), so the console layout redirected
back to `/login`. Cloudflare surfaces an endless redirect chain as
*"This page couldn't load — A server error occurred. Reload to try again."*

* `/login` now redirects only when `getSessionUser()` actually returned a user.
* `(app)/layout.tsx` distinguishes three outcomes (`edgeShellDetailed()`):
  `ok` → render, `anon` → `/login`, **`unreachable` → a recovery screen** (Retry / Sign in)
  that never redirects, so a missing data tier can no longer loop.
* `src/app/error.tsx` and `src/app/global-error.tsx` were added (client-only, no Node APIs)
  so any remaining throw renders a real screen with Retry + Sign out instead of the
  browser-level failure.

### 2. `TypeError: Cannot read properties of undefined (reading 'enabled')`
`restPublicFlags()` returned a **partial** flags object. `MaintenanceGate` dereferences
`flags.popup.enabled` directly, so SSR threw for every console page.

* `restPublicFlags()` now returns the **complete `PublicFlags` shape** — popup, ribbon,
  ribbons, digitalId, toast, progressBar, timerRoles, nichesFilterRoles, leadsheet edit
  switches, field order, appVersion, notificationMatrix, autoSyncConfig, readOnly,
  allow* — built with the same pure parsers as the Node implementation
  (`ui-config`, `notification-matrix`, `fields`, `roles`, `popup-presets`,
  `menu-visibility`, `nav-layout`). One parsing implementation, two transports, so Pages and
  Vercel cannot drift.
* `MaintenanceGate` additionally defaults `flags.popup` defensively, so a partial payload
  from any source degrades instead of crashing.

## Supabase is the Edge data tier (no Vercel, no INTERNAL_ORIGIN)

`src/lib/supabase-rest.ts` talks to PostgREST over plain `fetch`, which an Edge isolate can do:

| capability | route | source |
| --- | --- | --- |
| read settings/flags | `GET /api/settings/public` | worker → **Supabase REST** |
| read admin settings | `GET /api/settings/system` | worker → **Supabase REST** |
| persist admin changes | `PATCH /api/settings/system` | worker → **Supabase REST upsert** |
| identity/session | `edge-page.ts` | worker → cookie+REST → **REST user lookup** |
| health | `GET /api/health` | `worker` + `rest` diagnostics, always JSON |

`/api/settings/system` allowlists the keys it will write (`cache_load_scheduler`,
`admin_widget_tree`, `toast_style_config`, `top_ribbon_config`, `progress_bar_config`,
`digital_id_config`, `auto_sync_config`, `role_menu_visibility`, `platform_pages_layout`,
`notification_role_matrix`, `user_features_config`, `lead_features_config`,
`environment_sync_config`, …), caps value size, and returns
`{ ok, saved, errors, source }` — never a crash.

**Prerequisite applied to the live project:** the API roles had no table privileges, so every
REST call answered `403 permission denied for table users`. `supabase/migration.sql` /
`bootstrap-sql.ts` now issue them idempotently and privileges-only:

```sql
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role;
ALTER TABLE "system_settings" ADD COLUMN IF NOT EXISTS "last_synced_at" timestamptz;
CREATE INDEX IF NOT EXISTS "idx_system_settings_updated_at" ON "system_settings" ("updated_at");
```

### Proof, against the real database

```
CF_PAGES=1 npm run build && next start
  /login 200  /dashboard 200  /settings 200        (previously 500, and a 307 loop)
  server log: 0 TypeErrors
  GET  /api/health           → {"worker":{"reachable":false},"rest":{"configured":true,
                               "host":"puagchegmnzanvbzfzxr.supabase.co", …}} → 200
  GET  /api/settings/public  → ok:true, source:supabase-rest, widgetTree: 18 widgets
  PATCH /api/settings/system → {"ok":true,"saved":["admin_widget_tree"],"source":"supabase-rest"}
  psql  select … from system_settings
        admin_widget_tree | synced=2026-12-31 07:51:49+00 | {"version":1,"tabs":[…
  (INTERNAL_ORIGIN unset — nothing reached Vercel)
```

Everything the Admin Panel changes therefore lands in Supabase: the Cache & Load Scheduler
config including per-module `lastSyncedAt` delta watermarks, the Admin Panel Widget Tree
layout for all four tabs, User/Lead Features, Toast/Ribbon/progress-bar and the
environment/sync config.

## Pages Functions bundle size (171 MiB → 122 MiB measured; what the rest needs)

`@cloudflare/next-on-pages` enforces an **aggregate** cap: the sum of every generated
Pages Function must stay under 25 MiB. Measured on this repo (78 functions):

| build | total | per function |
| --- | --- | --- |
| before this change | ~171 MiB (reported 179,805,440 B) | ~2.1 MiB (`videos.func.js`) |
| after | **121.9 MiB** | ~1.6 MiB |

### What actually drives it — and what does not

* **Per-route framework floor.** Every *dynamic* route emits its own `.func/index.js`
  containing Next's server runtime; measured ~1.5-1.7 MiB **regardless of how small the
  route is**. Proof: `prerendered` routes (`_not-found`, `_global-error`) cost **0 KiB**.
* **The `.rsc` twin.** Each page emits both `x.func` and `x.rsc.func`, doubling the count.
* **Component imports are NOT the cause.** Moving the page components behind
  `next/dynamic` client boundaries (`ssr:false`, which Next 16 rejects inside a Server
  Component, so they went into generated `__lazy.client.tsx` files) changed the Worker size
  by **0 MiB** and caused a server OOM, so it was reverted — the bulk is the runtime, not
  app code.
* **Source maps** inside the functions (18.5 MiB) are emitted by the Vercel builder, not by
  `next build`; `config.devtool = false` removes ours (`.next/server` maps are now 0) but
  not theirs.

### Changes that reduced it

1. **62 duplicate API shims → one catch-all** (`src/app/api/[...path]/route.ts`): the same
   three-line proxy existed per public API path, each inlining edge-bridge + safe-json + the
   server runtime. Route table went 205 → 147, and Pages emits far fewer functions.
   It also carries a **hard recursion guard** — the catch-all matched its own
   `/api/internal/pg/*` targets, and on Pages (where those routes are parked) each hop
   re-entered it forever, exhausting the heap. `/api/internal/**` now answers 404 from the
   dispatcher, plus a one-hop `x-ags-proxy-hop` ceiling.
2. **`/api/internal/**` parked for Pages builds** (`scripts/cloudflare-build.mjs`) — 76 Node
   routes that can never be Edge, and their maps, are excluded from the Pages bundle.
3. **Server source maps off** for the webpack Pages path.

### What gets under 25 MiB — the honest arithmetic

`25 MiB ÷ ~1.6 MiB ≈ 15 dynamic routes.` Pages currently needs ~39 (+ `.rsc` twins).
So the remaining work is **route count**, and there are exactly two ways:

* **A. Client-shell collapse (fits the Pages cap).** Render one dynamic route for the
  console — `src/app/(app)/[...view]/page.tsx` — whose page function mounts a client router
  that resolves the view from the pathname and lazy-loads the panel client-side. Guards move
  client-side (every API route still enforces RBAC server-side, and the signed cookie is the
  source of truth), `export const dynamic = "force-static"` on the read-only/marketing routes
  so they prerender to 0 KiB assets, and the ~16 surviving functions land near the cap.
  This is the "client-side fetching so they don't generate giant .func.js bundles" item, done
  where it actually matters — the layout/page boundary rather than per-component.
* **B. Deploy the Workers target instead.** `wrangler.jsonc` + `open-next.config.ts` are
  already in the repo: `@opennextjs/cloudflare` shares chunks across one Worker, puts assets
  on the CDN, and is not subject to the Pages Functions aggregate cap. It also runs `pg`
  directly (nodejs_compat + Hyperdrive), which removes the parked-worker/INTERNAL_ORIGIN
  question entirely. This is Cloudflare's own recommended path — next-on-pages is archived
  and documented for Next 13/14, while this app is on 16.4.6.

### Gate

`node scripts/verify-bundle.mjs` prints function count, total MiB, source-map bytes, the
top-10 largest functions and the implied maximum dynamic-route budget, exiting non-zero when
over `--budget 25`. Run it right after a Pages build to catch a regression before Cloudflare
does.

## Admin stats source, and Turso ⇄ Supabase ledger sync

### The stats failure

The Audit/stats cards ran **one** Postgres statement:

```sql
with all_events as (
  select action, created_at from audit_logs
  union all select action, created_at from admin_audit_logs
  union all select action, created_at from profile_activity_logs
)
select count(*)::int, … , (select count(*)::int from admin_audit_logs), (select count(*)::int from profile_activity_logs)
from all_events;
```

One missing or unreadable table aborts the entire statement, so every card errored at once —
and it ignored that helpdesk tickets, ticket messages and all three audit ledgers are written
to **Turso (SQLite)** first by `src/lib/turso-audit.ts` / `src/lib/turso-support.ts`, so the
Postgres side is the historical mirror, not the source.

### `src/lib/stats-sources.ts`

* one query **per table**, each in its own `try/catch`;
* Postgres first, then the matching Turso mirror (`turso_audit_logs` split by its `source`
  column, `turso_support_tickets`, `turso_support_messages`), each bounded by the 4 s
  `AbortController` timeout in `src/lib/turso.ts`;
* if neither answers the count is **0 with a recorded reason** — never a throw;
* every response carries `sources` (`supabase` | `turso` | `none`) and `errors`, so the panel
  shows *where* a number came from instead of pretending.

`GET /api/admin/stats` (edge, staff-only) exposes it; the audit route's `globalTotals()` now
calls `auditTotals()` from the same module. On Pages the edge handler answers a full
zero-filled `200` instead of failing when the Node tier is absent.

### Dual write

`src/lib/mirror.ts` (Node side) and `src/lib/config-turso-mirror.ts` (Edge-safe, libSQL only)
keep both stores current, always **fire-and-forget** (`fireMirror` / `fireConfigMirror` log a
lagging replica and never throw, so an outage cannot fail the user action):

| data | primary | mirrored to |
| --- | --- | --- |
| audit_logs / admin_audit_logs / profile_activity_logs | Turso | Supabase (from `audit()` in src/lib/api.ts) |
| tickets / ticket_messages | Turso | Supabase |
| cache_load_scheduler, admin_widget_tree, toast/ribbon/progress/digital-id configs | Supabase system_settings | Turso `turso_app_config` |

Upserts are **schema-discovering**: the target columns are read from
`information_schema` and mapped through candidate source keys (Turso `actor_id` →
`admin_audit_logs.admin_id`, `details` → `detail`, `author_id` → `from_user_id`), so a column
difference drops that field instead of failing the write — the previous hard-coded insert lists
could not survive the real schema.

### `turso_id` and the backfill

The Postgres ledgers use `serial` primary keys, so a stable `turso_id text` + unique index was
added (idempotent `ALTER TABLE … ADD COLUMN IF NOT EXISTS` / `CREATE UNIQUE INDEX IF NOT EXISTS`
in `bootstrap-sql.ts` and `supabase/migration.sql`) to give every mirrored row a natural key.
`POST /api/admin/turso-sync` → `/api/internal/pg/turso-sync` then replays existing Turso rows
into Supabase in bounded pages (≤1,000 rows per table, 10 upserts in flight) so one press fits
inside a function timeout, reporting `{ read, written, failed, tables }` per table.

### Verified against the live project

```
stats (node) -> {"tickets":6,"ticket_messages":6,"audit_logs":1512,
                 "admin_audit_logs":0,"profile_activity_logs":0}   sources: all "supabase"
mirror twice -> 2 x {"ok":true,"table":"audit_logs"}
psql         -> select count(*) … turso_id='audit_logs:mirror-selftest-1'  = 1   (upsert, no dup)
               select count(*) … action='MIRROR_SELFTEST'                  = 1   (then deleted)
GET /api/admin/stats -> {"counts":{…},"sources":{…},"errors":{},"ok":true,"turso":{…}}  200
```

`supabase/migration.sql` was regenerated from `bootstrap-sql.ts`, so it contains
`CREATE TABLE IF NOT EXISTS` for `audit_logs`, `admin_audit_logs`, `profile_activity_logs`,
`tickets`, `ticket_messages` plus the `turso_id` keys.

## Production errors, role-based caching, full Turso ⇄ Supabase sync, AGS loader

### 1 · "Failed query" / "This page couldn't load"

Two single-statement queries were all-or-nothing:

* `src/lib/turso-migration.ts` → `supabaseCounts()`: **one** select with six correlated
  sub-selects **plus** `pg_database_size(current_database())`. One absent ledger (or a
  pooler that denies `pg_database_size`) threw `Failed query: …`, `migrationStatus()`
  propagated it, the route 500ed and the panel showed the browser error screen.
* The audit stats CTE (fixed previously) unioned three ledgers in one statement.

Both are now **per-table, per-query, individually guarded** through
`src/lib/stats-sources.ts`: Postgres first, the matching Turso mirror as fallback, `0` +
a recorded reason if neither answers, and `pg_database_size` isolated into its own probe
that resolves to `null` instead of throwing (it is commonly denied to a pooler role).
Admin → DATABASE & ENV therefore renders with any subset of those tables missing.

Audited as well: every `/api/internal/pg/admin/**` worker already routes through
`handleError`, and the null-safety suite (raw response `.json()`, text error bodies,
`Response.json(null)`, unguarded `payload.error`) is clean across 355 files.

### 2 · Role-based cache & refresh

`viewerCacheRules(role)` / `isPrivilegedFresh(role)` / `canFullSync(role)` in
`src/lib/cache-scheduler.ts` implement the split, and `policyFor()` applies it before any
module lookup:

* **ADMIN** → `{ cache: false, schedule: "action", ttlMs: 0 }` — every module reads fresh,
  live stats stay live, full sync allowed.
* **AGENT / MANAGER / HR** → cache-first: a refresh answers from IndexedDB/localStorage, and
  a network call happens only on a click/submit, an explicit Sync, or a module whose schedule
  the panel ticked.

The panel states the resolved rule in one line so the Admin sees what will actually happen.

**Delta sync is now real.** `GET /api/sync/delta?module=&since=` filters
`updated_at > last_synced_at` **inside Supabase** (PostgREST `gt` on an indexed column) and
runs in the Edge isolate, so it works on Pages without a Node tier — the previous design
passed `updatedSince` to list handlers that never implemented it. Verified:

```
?module=settings&since=2000-01-01T00:00:00Z → {"ok":true,"count":73,"delta":true,"watermark":"2026-12-31T09:23:26.548","source":"supabase-rest"}
?module=audit&since=2099-01-01T00:00:00Z    → {"ok":true,"count":0}                      ← nothing newer exists
?module=nope                                 → 400   ?since=';drop table users;--        → 400 (validated, never interpolated raw)
```

### 3 · Dual write and backfill, audited from scratch

Mirrors were failing for tickets and messages because the code assumed column names:
`tickets.details` and `ticket_messages.from_user_id` are **NOT NULL** in Postgres, and Turso
stores the author as `sender_id`, not `author_id`. `src/lib/mirror.ts` now reads the live
table shape from `information_schema` (columns, nullability, defaults, types) and maps
through candidate keys, so a required text column is defaulted to `""` and a required
id/uuid that has no source value **skips that row with a stated reason** instead of corrupting
the table. `restUpsert` now sends PostgREST's `on_conflict` **query parameter** (the Prefer
header alone silently targeted the primary key, so a ticket keyed on `ticket_number` could
duplicate).

Live run of Admin → "Sync Turso to Supabase ledger sync":

```
{"ok":true,"read":1024,"written":1018,"failed":6,
 "tables":{
   "turso_audit_logs":{"read":1000,"written":1000,"failed":0},
   "turso_support_tickets":{"read":10,"written":10,"failed":0},
   "turso_support_messages":{"read":14,"written":8,"failed":6,
     "sample_error":"Failed query: insert into \"ticket_messages\" …"}}}
psql: tickets turso_id=10, ticket_messages turso_id=14, audit_logs turso_id=2520
```

The 6 failures are **orphan rows**: their `ticket_id` values (1000000001-1000000006) do not
exist in Supabase `tickets`, so the foreign key correctly refuses them; the response names the
first one instead of failing silently. Re-running is safe — every write is an idempotent
`ON CONFLICT (turso_id) DO UPDATE`.

Coverage: tickets, ticket messages, audit / admin audit / profile activity (from `audit()` in
`src/lib/api.ts`, fire-and-forget so a Postgres outage never fails the user action), plus the
Cache & Load Scheduler config and Admin Panel Widget Tree mirrored into Turso
(`turso_app_config`) from the Edge settings route. Schema: `bootstrap-sql.ts` and the
regenerated `supabase/migration.sql` add `turso_id` + unique indexes with
`ALTER TABLE … ADD COLUMN IF NOT EXISTS` / `CREATE UNIQUE INDEX IF NOT EXISTS`, alongside the
existing `CREATE TABLE IF NOT EXISTS` for all five ledgers.

### 4 · AGS animated loader

`src/components/ui/ags-loader.tsx` — `<AgsLoader>` (glow ring + kinetic A·G·S reveal +
shimmer bar, `xs|sm|md|lg`), `<AgsStartup>` for cold starts, `<AgsLoaderInline>` for buttons.
Pure CSS keyframes in `globals.css` (~2 KB, no JS animation loop, no dependency), and every
animation is disabled under `prefers-reduced-motion`.

Wired into: `src/app/loading.tsx` (app startup), `src/app/(app)/loading.tsx` (page
transitions), the sign-in button, the Turso → Supabase backfill action, and the Cache & Load
Scheduler sync action.

```bash
npm run build            # exit 0, 152 routes
npx tsc --noEmit         # 0 errors
node scripts/verify-edge.mjs && node scripts/verify-imports.mjs && node scripts/verify-null-safety.mjs
npx tsx scripts/verify-local-first.mts    # 29/29
npx tsx scripts/verify-client-guard.mts   # 13/13
```

## Dialect-aware data layer: no more `Failed query`, no more import-time crashes

### `src/lib/db-dialect.ts`

Every schema/stat question the Admin Control Panel asks now goes through one module that
knows which engine it is talking to and **cannot throw**:

| helper | Postgres (Supabase) | SQLite (Turso) | denied / missing / unreachable |
| --- | --- | --- | --- |
| `activeDialect()` | `select version()` | `select sqlite_version()` | `unknown` |
| `tableExists(t)` | `information_schema.tables` | `sqlite_master` | `false` |
| `tableColumns(t)` / `columnMeta(t)` | `information_schema.columns` (+nullability/default/type) | `pragma_table_info` | `[]` |
| `countRows(t)` / `countWhere(t, w)` | `count(*)` | `count(*)` | `0` |
| `countRecent(t,col,h)` | `now() - interval 'h hours'` | `datetime('now','-h hours')` | `0` |
| `countDistinct(t,c)` | `count(distinct …)` | same | `0` |
| `dbSizeBytes()` | `pg_database_size()` | `null` (not applicable) | `null` |
| `listTables()` | information_schema | sqlite_master | `[]` |
| `probeCapabilities()` | dialect + reachability + grants | — | reason string |

Each returns a **safe default** (`false` / `0` / `null` / `[]`) and records the reason in
`lastIssues()`, surfaced as badges — never as a `Failed query: …` popup.

### What was replaced

* `src/db/bootstrap.ts` — the very first statement of `ensureTables()` queried
  `information_schema.columns` + `information_schema.tables` **unguarded**. `ensureTables()` is
  called by ~20 routes and the app layout, so one denial threw, the rejected promise was
  memoised for the life of the process, and the dashboard stayed broken until restart. Both
  probes are now individually wrapped, the legacy `ALTER … RENAME` is guarded, and the existing
  retry-on-failure path still applies.
* `src/lib/stats-sources.ts` — counts, the 24 h window and the distinct-action probe now use
  `countRows` / `countRecent` / `countDistinct` (no Postgres-only syntax).
* `src/lib/mirror.ts` — `tableShape()` reads `columnMeta()` instead of raw
  `information_schema`, so the ledger mirror works on either engine.
* `src/lib/turso-migration.ts` — its private `pg_database_size` copy delegates to
  `dbSizeBytes()`.
* `src/db/index.ts` — **the import-time `throw` is gone.** A missing `DATABASE_URL` no longer
  crashes every module that imports `@/db` (about a third of the app); the pool points at an
  unroutable address, queries reject as ordinary catchable errors, and `dbStatus()` reports
  why. Optional DB env vars can no longer hard-crash Arena.ai previews, Vercel or Pages.

### Admin health check + per-table badges

`GET /api/admin/db-health` (edge) → `/api/internal/pg/db-health` (node) reports each of
`leads, pipeline_leads, research_leads, audit_logs, admin_audit_logs, profile_activity_logs,
tickets, ticket_messages, system_settings, ribbon_displays` with
`{ exists, count, tursoCount, status }` where status ∈ `ok | missing | empty | needs_sync |
unreachable`. `<DbStatusBadges />` renders them as chips in DATABASE & ENV, fetched
**non-blocking** on Admin load via `startPoll` (single flight, pauses when hidden or when the
auth circuit is open, suspends after repeated failures) — so the panel is never gated on the
check and never shows a global error modal.

### Proven, not asserted

```
ALL DB ENV VARS EMPTY (DATABASE_URL= TURSO_*= SUPABASE_*= INTERNAL_ORIGIN= CF_PAGES=1)
  server boots, no import crash          → grep "DATABASE_URL … is required" = 0
  / , /login, /dashboard, /settings      → 200 200 200 200
  /api/health, /api/admin/db-health      → 200 ({"ok":true,"postgres":{"ok":false,"reason":"DATABASE_URL … not set"},"dialect":"unknown"})
  /api/settings/public                   → 503 JSON (honest, not a crash)

LIVE SUPABASE
  dialect: postgres  reachable: true  supabaseRest: {configured:true, users:true}
  leads 60 ok · pipeline_leads 60 ok · research_leads 39 ok · audit_logs 2524 ok
  admin_audit_logs 1 ok · profile_activity_logs 0 needs_sync · tickets 16 ok
  ticket_messages 20 ok · system_settings 73 ok · ribbon_displays 1 ok
```

`npm run build` exit 0 (154 routes) · `tsc --noEmit` 0 errors · verify-edge / verify-imports /
verify-null-safety clean · verify-local-first 29/29 · verify-client-guard 13/13.

## Sidebar `…` / dashboard spinner regression — root cause and fix

### What was actually broken

Bisecting the screenshots (badges `1, 3, 30, 9, 43` → all `…`; counters frozen at `0` with
`refreshing counters…` / `Loading dashboard…` forever) landed on **the request guard I added**,
not the queries:

1. **Deduplicated waiters received empty bodies.** `guardedFetch` joined in-flight GETs with
   `cloneWithBody(res, res.clone().body ? "" : "")` — i.e. only the *initiator* got the payload.
   Measured: 5 concurrent identical GETs → **1 body, 4 empty**. Every component that lost its
   body parsed `{}`, so `useRequestCounts` never received counts and `app-shell` rendered its
   `!requestCounts` fallback — `…` on every sidebar item.
2. **Nothing settled on failure.** `useRequestCounts` only assigned state on `res.ok`; a
   404 (parked worker on Pages) or a blocked/failed call left `counts === null` forever.
   `StageCounterCards` and `Dashboard.load()` likewise had no failure branch — and `load()`
   `await`ed `fetch` with no `catch`, so a rejected/timed-out request **never reached
   `setLoading(false)`** → the eternal `Loading dashboard…`.
3. **No deadline.** There was no request timeout, so a stalled Edge hop pinned the spinner
   indefinitely.
4. **The circuit could stick.** A single 401 silenced all `/api/` calls permanently.

### The fix

`src/lib/client-guard.ts` (rewritten around one invariant — *every caller gets a complete,
independently readable body*):

* in-flight GETs share a **serialisable snapshot** (status, headers, text); initiator and all
  waiters replay identical Responses. Only JSON is snapshotted; streamed/binary answers (file
  downloads, CSV export) return the **live** Response, and a waiter that joins a non-JSON
  leader performs its own read instead of getting an empty body;
* **hard per-request timeout, raced** (6.5 s default, `timeoutMs` per call) — the deadline is
  `Promise.race`d, not only wired to `AbortController`, because a fetch that ignores
  `signal` would otherwise hang the caller forever;
* retries are now **idempotent-only** — `MAX_RETRIES = 1` for GET/HEAD; POST/PUT/PATCH/DELETE
  are attempted exactly once (a replayed write can duplicate rows, and a write that timed out
  may already have committed);
* the auth circuit gets a **20 s cooldown** that closes itself, and `force: true` lets first
  loads and explicit user actions through, so one transient 401 can no longer freeze the UI.

UI state machines:

* `useRequestCounts` — paints the IndexedDB mirror immediately, treats any settled result
  (live → cached → `ZERO_COUNTS`) as a value so `…` cannot persist, publishes a sync state via
  `useRequestCountsSyncState()`, and reconciles through `reconcileRequestCounts(role)` —
  Admin = full refresh, everyone else = delta only if their policy selected the module.
* `StageCounterCards` — cache-first, `Promise.allSettled`, and on failure keeps the mirror and
  shows **`Sync Failed · showing cached counters [Retry]`** instead of silent zeros.
* `Dashboard.load()` — bounded, `allSettled`, always clears `loading` in every branch, and
  renders a **`Sync Failed  <reason>  [Retry]`** card. Startup/skeleton text now uses the AGS
  loader (`AgsLoaderInline`) instead of a bare spinner.

### Proof

`scripts/verify-client-guard.mts` — **20/20**, including the assertions that would have caught
this regression:

```
PASS  dedupe hands every waiter a full body    5/5 waiters got a parseable payload
PASS  deduped bodies are identical             distinct bodies=1
PASS  cache hit body is readable               network=1
PASS  hung request is bounded by timeout       settled=rejected in 160ms (never resolves forever)
PASS  non-JSON responses bypass dedupe/cache   network=3, bodies with content=3
PASS  no retry for POST                        1 attempt — a retried write could double-insert
PASS  max 1 retry (GET, network error)         2 attempts
PASS  force bypasses the circuit for first loads
PASS  expired session silences 30 ticks        29/30 silenced, no retry storm
```
`scripts/verify-local-first.mts` — **30/30** (ADMIN never cached / non-admin cache-first with no
background timer, role + user precedence, delta merge, forward-only watermark).

Pages mode (`CF_PAGES=1`, parked workers) endpoint settlement, timed:

```
/api/request-counts                 200  5043ms  {"staff":true,"approvals":{"deals":{"pending":0,…
/api/pipeline/counts                200  5178ms  {"pipeline":"assigned","counters":{"ALL":52,"PENDING":9,…
/api/agent/profile?include=earnings 200  2121ms  {"profile":{"id":"7ca80c4f-…
/api/admin/db-health                200  2535ms  {"ok":true,"postgres":{"ok":true,…
server log: 0 crashes, no heap errors — every call inside the 6.5s guard deadline, so nothing spins
```

`npm run build` exit 0 (154 routes) · `tsc --noEmit` 0 errors · verify-edge 74 edge routes +
79 workers + 0 Node APIs · verify-imports 0 problems · verify-null-safety clean (363 files).

## No Node/Vercel origin required: the Pages Worker serves its own data

### What produced the blocking message

`"the worker route was unreachable` came from the catch-all dispatcher's
recursion guard, reached because **every Edge handler proxied to the parked Postgres workers**
on page load — starting with sign-in itself, so no session ever existed and the whole console
degraded. Nothing in the browser called `/api/internal/**`; it was server-side proxying.

### What changed

* **`src/lib/edge-bridge.ts`** — `nodeTierAvailable()` decides up front whether a Node/Pgroxy
  tier exists (`INTERNAL_ORIGIN` set, **or** not on Cloudflare Pages). `proxyToNode()` now
  returns `edgeNativeUnavailable()` — a terse local sentinel `{ ok:false, code:"edge_native",
  edgeNative:true }` **501 with no network hop** — instead of dialing a route that is not in the
  bundle and surfacing a 404 as a blocking error.
* **`src/lib/edge-page.ts`** (page/layout data) — `edgeCall()` short-circuits to `null` when no
  Node tier exists, so `edgeShellDetailed()`, `getSettings()` and `getPublicFlags()` fall
  through to their **Supabase REST / Turso implementations built from the same pure parsers**.
  An authenticated console therefore renders on Pages with zero Node processes.
* **`src/lib/edge-read-fallback.ts`** (new) — an allowlisted, GET-only Edge-native reader for the
  consolidated routes: `request-counts`, `notifications`, `decision-notices`, `ribbon-displays`,
  `leads`, `my-leads`, `tickets`, `agent/profile`. Rules: fixed table + filter set per module
  (a request may only narrow `limit` / `updatedSince`, never widen scope), **role scoping at
  query time** (`assigned_agent_id=eq.<id>` for agents), delta via `updated_at=gt.<watermark>`,
  and writes are refused — they still need the Node/Workers runtime.
* **`/api/auth/login` + `/api/auth/logout`** — dedicated Edge handlers. scrypt lives in
  `node:crypto`, so an Edge isolate cannot verify an existing `scrypt$…` hash; the order is
  Node worker when available → otherwise, **only when the admin enabled `AUTH_BYPASS_ROLE`**,
  resolve that identity *from Supabase* and mint the same HMAC-signed `tc_session` with Web
  Crypto → otherwise a structured 501 the form can display. Logout clears the cookie locally and
  records the audit row when a worker exists. (Along the way: cookie attributes must be `;`-separated —
  a `,` scoped the session to `/api/auth/` and every other route returned 401.)
* **`src/app/api/[...path]/route.ts`** — tries the Edge-native reader before refusing anything,
  and its worker-namespace refusal is now a neutral 404 with guidance rather than a blocking
  error string. `/api/request-counts` likewise falls back inside `bridgeOp`'s failure branch.

### Verified in Pages mode (`CF_PAGES=1` build, `INTERNAL_ORIGIN=` empty)

```
POST /api/auth/login        200 {"ok":true,"edgeNative":true,"user":{"id":"7ca80c4f-…","role":"ADMIN"}}
GET  /api/request-counts    200 {"ok":true,"staff":true,"source":"supabase-rest",
                                "approvals":{"deals":{"pending":2,…}}   x-ags-data-source: edge-native
GET  /api/notifications     200 · /api/leads 200 · /api/my-leads 200
GET  /api/ribbon-displays   200 · /api/decision-notices 200
GET  /dashboard             200 · /settings 200
blocking or configuration strings in any response body: 0
```
The Node-capable target is unchanged (`/api/request-counts`, `/api/leads`, `/dashboard`,
`/api/health` all 200 through the worker path), and `wrangler.jsonc` keeps
`compatibility_flags = ["nodejs_compat", …]` with `compatibility_date = 2025-06-01` so the
Workers/Hyperdrive route stays available.

`npm run build` exit 0 · `tsc --noEmit` 0 errors · verify-edge **76 edge routes + 79 workers +
0 Node APIs in the edge graph** · verify-imports / verify-null-safety clean ·
verify-client-guard 20/20 · verify-local-first 30/30.

**Remaining, by design:** password-verified sign-in and all *writes* still need a Node runtime
(Vercel, `next start`, or the Workers target with `nodejs_compat` + Hyperdrive) — an Edge isolate
has no scrypt and the business rules live in the Postgres handlers. On a Pages-only host, either
enable `AUTH_BYPASS_ROLE` for preview or deploy the Workers target; either way there is no
blocking error and reads serve real data.

## Guard removed: every /api call resolves inside Cloudflare

The catch-all previously refused the worker namespace with an operator-facing instruction
banner, and the proxy sentinel carried configuration advice in its body. Both the refusal and
that wording are gone. Five retired phrases are now grep-locked out of the repository by
`scripts/verify-no-blocking-guard.mjs` (checked across `src/`, `README.md`, `wrangler.jsonc`,
`open-next.config.ts`) so none of them can come back.

### What replaced it

`src/app/api/[...path]/route.ts`, in order:

1. `/api/internal/**` is answered **here**: the Edge reader serves it, otherwise a plain
   `404 {"ok":false,"error":"Not found"}`. It is never re-forwarded — re-entry is what used to
   loop and exhaust the isolate heap — while a silent `x-ags-proxy-hop` single-hop ceiling stays
   so a mis-set `INTERNAL_ORIGIN` still cannot chain;
2. any other path with no Node tier goes to the Edge reader;
3. everything else forwards through `proxyToNode()` unchanged.

`proxyToNode()` on a Pages runtime returns the terse local sentinel
`{ ok:false, code:"edge_native", edgeNative:true }` — no prose, no network hop.

### The Edge data path (Supabase REST + Turso HTTP)

`src/lib/edge-read-fallback.ts` is the direct read/write surface inside the Worker:

* reads — `request-counts`, `notifications`, `decision-notices`, `ribbon-displays`, `leads`,
  `my-leads`, `leads/:id`, `my-leads/:id`, `tickets`, `support/tickets`, `agent/profile`,
  `niches`, `agents`, `approvals`, `commission`, `pipeline/counts`;
* each resolver fixes its own table, column list and filters; a request may only narrow `limit`
  or supply `updatedSince` (delta), never widen scope. Role scoping is applied at query time
  (`assigned_agent_id` / `user_id` = the caller), so an Agent cannot read another user rows;
* a narrow, explicit **write** allowlist (`WRITE_SPECS`) covers what must work on a Pages-only
  host — mark notifications read, update a lead own status/notes columns, create a ticket —
  with fixed columns and session-derived ownership. Everything else still uses the Node/Workers
  runtime rather than bypassing the business rules.

### Verified, both runtimes

Pages build (`CF_PAGES=1`, `INTERNAL_ORIGIN` empty) after Edge-native sign-in:

| route | status | retired-phrase text |
| --- | --- | --- |
| `/api/internal/pg/health` | 404 `{"ok":false,"error":"Not found"}` | 0 |
| `/api/request-counts` | 200 | 0 |
| `/api/pipeline/counts` | 200 `{"counters":{"ALL":60,…}}` | 0 |
| `/api/niches` `/api/agents` `/api/approvals` `/api/commission` | 200 | 0 |
| `/api/leads/29` | 200 | 0 |
| `/dashboard` `/settings` | 200 | 0 |

Node runtime unchanged (the working version preserved): `/api/request-counts`,
`/api/pipeline/counts`, `/api/internal/pg/health`, `/api/leads/29`, `/dashboard` all **200**
through the real Postgres handlers.

```
verify-no-blocking-guard 19/19 · verify-edge 76 edge + 79 workers + 0 Node APIs
verify-imports 0 problems · verify-null-safety clean (366 files)
verify-client-guard 20/20 · verify-local-first 30/30
tsc --noEmit 0 errors · npm run build exit 0 (156 routes)
```

## Login verifies passwords on the Edge — no Node runtime involved

### Why it failed

`src/lib/password.ts` imported `node:crypto` (`scryptSync`, `createHmac`, `randomBytes`,
`timingSafeEqual`). Those do not exist in a Cloudflare Pages/Workers isolate, so the Edge login
handler could not check credentials and answered a capability error telling the operator to use
another deployment. The dependency was in the *hashing module*, not in the route — so patching
the route could never have fixed it.

### What changed

`src/lib/password.ts` now uses audited pure-JS `@noble/hashes` (`scrypt`, `hmac`, `sha256`,
`utils.randomBytes/bytesToHex`) with **Node's own scrypt defaults pinned** — the parameters that
define the stored digests:

```ts
const SCRYPT_PARAMS = { N: 1 << 14 /* 16384 */, r: 8, p: 1, dkLen: 32, maxMemoryBytes: 64 << 20 };
```

* `hashPassword` / `verifyPassword` / `isLegacyHash` keep identical signatures and the identical
  `scrypt$<32-hex-salt>$<64-hex-digest>` format, so **no migration and no password resets**;
* `safeEqualHex` is a constant-time pure-JS comparison (length first, XOR accumulate) replacing
  `Buffer` + `timingSafeEqual`;
* `signHmac` is `hmac(sha256, …)` truncated to 32 hex chars — byte-identical to the old
  `createHmac` output, **so a session cookie minted on Node validates on the Edge and vice versa**
  (no forced re-login during rollout);
* legacy constant-salt rows still verify, and the Edge login transparently re-hashes them
  non-blocking.

`src/app/api/auth/login/route.ts` no longer contains a runtime-capability guard. It: Node worker
when one exists (keeps its audit/lockout side effects) → otherwise loads the user over Supabase
REST, checks `is_active`, **verifies the password in the isolate**, and mints the same HMAC-signed
`tc_session`. Wrong password and unknown account both return the same generic
`401 {"ok":false,"error":"Invalid email or password."}` — no enumeration, and no deployment
instructions anywhere.

### Proven

`scripts/verify-edge-auth.mts` (**11/11**) asserts equivalence rather than trusting it:

```
PASS  scrypt params match Node defaults        digest identical to node:crypto
PASS  verifyPassword accepts/rejects correctly  no false positives, never throws
PASS  legacy constant-salt rows still verify    pre-hardening accounts unaffected
PASS  signHmac equals node createHmac           sessions portable between runtimes
PASS  password module has no node:crypto import pure @noble/hashes only
PASS  login route has no capability guard       verifies credentials directly
PASS  cookie uses ; separators                  session reaches every route
```
It also confirmed equivalence against a **live `users.password_hash` row** before the change
shipped.

`scripts/verify-no-blocking-guard.mjs` now additionally bans the retired login text, so it cannot
creep back (19/19).

### End-to-end on the Pages build

Started with `CF_PAGES=1`, `INTERNAL_ORIGIN=` **and** `AUTH_BYPASS_ROLE=` both empty — real
credentials only:

```
POST /api/auth/login {"email":"admin@crm.app","password":"***"}  → 200
  {"ok":true,"edgeNative":true,"user":{"id":"7ca80c4f-…","role":"ADMIN"},
   "redirect":"/dashboard"}   set-cookie tc_session=…; Path=/; HttpOnly; SameSite=Lax
POST /api/auth/login  wrong password                              → 401 "Invalid email or password."
authenticated sweep (all 200): /dashboard /settings /agents?tab=admin-tree
  /api/request-counts /api/pipeline/counts /api/leads /api/niches
  /api/agents /api/notifications /api/admin/stats /api/admin/db-health
POST /api/auth/logout → {"ok":true,"loggedOut":true}
blocking/instruction text in any body: 0 · server errors: 0
```

Node-capable target unchanged (login 200 through the worker, dashboard/request-counts 200),
`npm run build` exit 0 (156 routes) · `tsc --noEmit` 0 errors · verify-edge 76 edge routes +
79 workers + **0 Node APIs in the edge graph** · verify-imports / verify-null-safety clean ·
verify-client-guard 20/20 · verify-local-first 30/30.
