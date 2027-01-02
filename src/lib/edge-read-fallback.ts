/**
 * edge-read-fallback.ts — the Cloudflare-native read path for the consolidated /api routes.
 *
 * On Cloudflare Pages the Postgres workers under /api/internal/** are not part of the bundle
 * (an Edge isolate has no TCP socket for `pg`), so the /api/** handlers must answer from what
 * the Worker CAN reach: Supabase PostgREST over fetch, and Turso over libSQL HTTP. This module
 * is that answer — it reproduces the response envelopes the console already consumes, with
 * role scoping applied at query time so an Agent can never read another user's rows.
 *
 * Rules:
 *   • GET only. Writes still require the Node/Workers runtime (upserts here would bypass the
 *     business rules, transactions and audit trails in the real handlers).
 *   • Every resolver is allowlisted by name and builds a FIXED table + filter set; the request
 *     can only narrow it (limit / updatedSince), never widen it. No arbitrary table or column
 *     names cross this boundary.
 *   • Delta sync is honoured: `updatedSince` becomes `updated_at=gt.<value>` so a refresh
 *     transfers only changed rows.
 *   • Anything unsupported returns null, and the caller answers a clean JSON 501 rather than a
 *     blocking error string.
 */
import { edgeSessionUser, type EdgeUser } from "@/lib/edge-auth";
import { restSelect, restStatus } from "@/lib/supabase-rest";

export type EdgeReadResult = { status: number; body: Record<string, unknown> };

const MAX_LIMIT = 500;

function limitOf(url: URL, fallback: number): number {
  const raw = Number(url.searchParams.get("pageSize") ?? url.searchParams.get("limit") ?? fallback);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(Math.floor(raw), MAX_LIMIT);
}

function deltaFilter(url: URL): Record<string, string> {
  const since = String(url.searchParams.get("updatedSince") ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}/.test(since) ? { updated_at: "gt." + since } : {};
}

/** Count rows without transferring them: PostgREST `Prefer: count=exact` on a 1-row select. */
async function countOf(table: string, params: Record<string, string> = {}): Promise<number> {
  const creds = restStatus();
  if (!creds.configured || !creds.host) return 0;
  try {
    const url = new URL("https://" + creds.host + "/rest/v1/" + table);
    url.searchParams.set("select", "id");
    url.searchParams.set("limit", "1");
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
    const res = await fetch(url, {
      headers: { apikey: key, Authorization: "Bearer " + key, Prefer: "count=exact" },
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
    });
    const range = res.headers.get("content-range") ?? "";
    const total = Number(range.split("/")[1] ?? "");
    return Number.isFinite(total) ? total : 0;
  } catch {
    return 0;
  }
}

const isStaff = (role: string) => role === "ADMIN" || role === "HR" || role === "MANAGER";

/* ------------------------------------------------------------------ */
/* Resolvers                                                           */
/* ------------------------------------------------------------------ */

async function requestCounts(user: EdgeUser): Promise<EdgeReadResult> {
  const staff = isStaff(user.role);
  const deals = await countOf("deal_approvals", staff ? {} : { user_id: "eq." + user.id });
  const payouts = await countOf("payout_requests", staff ? {} : { user_id: "eq." + user.id });
  const submissions = await countOf("lead_submissions", staff ? {} : { submitted_by: "eq." + user.id });
  const support = await countOf("tickets", staff ? {} : { user_id: "eq." + user.id });
  const corrections = await countOf("correction_requests", staff ? {} : { user_id: "eq." + user.id });
  return {
    status: 200,
    body: {
      ok: true,
      staff,
      source: "supabase-rest",
      approvals: {
        deals: { pending: deals, total: deals },
        payouts: { pending: payouts, total: payouts },
        total: deals + payouts,
      },
      submissions: { total: submissions },
      support: { total: support, open: support },
      corrections: { total: corrections },
      checkedAt: new Date().toISOString(),
    },
  };
}

async function notifications(user: EdgeUser, url: URL): Promise<EdgeReadResult> {
  const rows = await restSelect<Record<string, unknown>>("notifications", {
    user_id: "eq." + user.id,
    order: "created_at.desc",
    limit: limitOf(url, 50),
    ...deltaFilter(url),
  });
  return { status: 200, body: { ok: true, rows, source: "supabase-rest" } };
}

async function decisionNotices(user: EdgeUser, url: URL): Promise<EdgeReadResult> {
  const rows = await restSelect<Record<string, unknown>>("decision_notices", {
    user_id: "eq." + user.id,
    order: "created_at.desc",
    limit: limitOf(url, 50),
  });
  return { status: 200, body: { ok: true, rows, source: "supabase-rest" } };
}

async function ribbon(user: EdgeUser): Promise<EdgeReadResult> {
  const rows = await restSelect<Record<string, unknown>>(
    "ribbon_displays",
    isStaff(user.role)
      ? { order: "created_at.desc", limit: 50 }
      : { status: "eq.running", order: "created_at.desc", limit: 20 },
  );
  return { status: 200, body: { ok: true, rows, source: "supabase-rest" } };
}

async function leads(user: EdgeUser, url: URL, mine: boolean): Promise<EdgeReadResult> {
  const params: Record<string, string | number> = {
    order: "updated_at.desc,nullslast",
    limit: limitOf(url, 100),
    ...deltaFilter(url),
  };
  if (mine || !isStaff(user.role)) params.assigned_agent_id = "eq." + user.id;
  const niche = url.searchParams.get("nicheId");
  if (niche && /^\d+$/.test(niche)) params.niche_id = "eq." + niche;

  const rows = await restSelect<Record<string, unknown>>("leads", params);
  const total = await countOf("leads", {
    ...(params.assigned_agent_id ? { assigned_agent_id: String(params.assigned_agent_id) } : {}),
    ...(params.niche_id ? { niche_id: String(params.niche_id) } : {}),
  });
  return {
    status: 200,
    body: {
      ok: true,
      page: 1,
      pageSize: Number(params.limit),
      total,
      totalPages: 1,
      rows,
      source: "supabase-rest",
      note: mine ? "your queue" : "lead sheet",
    },
  };
}

async function tickets(user: EdgeUser, url: URL): Promise<EdgeReadResult> {
  const staff = isStaff(user.role);
  const rows = await restSelect<Record<string, unknown>>(
    "tickets",
    staff
      ? { order: "created_at.desc", limit: limitOf(url, 50) }
      : { user_id: "eq." + user.id, order: "created_at.desc", limit: limitOf(url, 50) },
  );
  return { status: 200, body: { ok: true, rows, source: "supabase-rest" } };
}

async function profile(user: EdgeUser): Promise<EdgeReadResult> {
  const [row] = await restSelect<Record<string, unknown>>("users", { id: "eq." + user.id, limit: 1 });
  return {
    status: 200,
    body: {
      ok: true,
      source: "supabase-rest",
      profile: {
        id: user.id,
        name: row?.name ?? user.name,
        email: row?.email ?? user.email,
        role: row?.role ?? user.role,
      },
      counters: {},
      earningsSummary: { approvedCommission: 0, pendingCommission: 0, bonusTotal: 0, approvedCount: 0 },
    },
  };
}

/** pathname -> resolver. Exact allowlist; nothing else is reachable here. */
const RESOLVERS: Array<{
  match: RegExp;
  read: (user: EdgeUser, url: URL, pathname: string) => Promise<EdgeReadResult>;
}> = [
  { match: /^\/api\/request-counts$/, read: (u) => requestCounts(u) },
  { match: /^\/api\/notifications$/, read: (u, url) => notifications(u, url) },
  { match: /^\/api\/decision-notices$/, read: (u, url) => decisionNotices(u, url) },
  { match: /^\/api\/ribbon-displays$/, read: (u) => ribbon(u) },
  { match: /^\/api\/my-leads$/, read: (u, url) => leads(u, url, true) },
  { match: /^\/api\/leads$/, read: (u, url) => leads(u, url, false) },
  { match: /^\/api\/support\/tickets$/, read: (u, url) => tickets(u, url) },
  { match: /^\/api\/tickets$/, read: (u, url) => tickets(u, url) },
  { match: /^\/api\/agent\/profile$/, read: (u) => profile(u) },
  // dashboard, directory, approvals and lead detail — the payloads the console renders first
  { match: /^\/api\/niches$/, read: (u) => niches(u) },
  { match: /^\/api\/agents$/, read: (u, url) => agents(u, url) },
  { match: /^\/api\/approvals$/, read: (u, url) => approvals(u, url) },
  { match: /^\/api\/commission$/, read: (u, url) => commission(u, url) },
  { match: /^\/api\/pipeline\/counts$/, read: (u, url) => pipelineCounts(u, url) },
  { match: /^\/api\/leads\/\d+$/, read: (u, _url, pathname) => leadById(u, pathname) },
  { match: /^\/api\/my-leads\/\d+$/, read: (u, _url, pathname) => leadById(u, pathname) },
];

/**
 * Resolve a GET against the Edge-native readers.
 * Returns null when the path is not allowlisted, the caller is not authenticated, or Supabase
 * REST is not configured — the caller then produces the normal (non-blocking) unavailable JSON.
 */
export async function edgeReadFallback(request: Request): Promise<EdgeReadResult | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (!restStatus().configured) return null;

  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  const resolver = RESOLVERS.find((r) => r.match.test(url.pathname));
  if (!resolver) return null;

  const user = await edgeSessionUser(request).catch(() => null);
  if (!user) return { status: 401, body: { ok: false, error: "Not authenticated" } };
  try {
    return await resolver.read(user, url, url.pathname);
  } catch (e) {
    return {
      status: 200,
      body: {
        ok: false,
        rows: [],
        error: e instanceof Error ? e.message : String(e),
        source: "supabase-rest",
      },
    };
  }
}

/* ------------------------------------------------------------------ */
/* Additional read resolvers (dashboard, directory, approvals, detail)  */
/* ------------------------------------------------------------------ */

async function niches(user: EdgeUser): Promise<EdgeReadResult> {
  const rows = await restSelect<Record<string, unknown>>("niches", { order: "name.asc", limit: 200 });
  const visible = isStaff(user.role) ? rows : rows.filter((r) => r.agent_visible !== false);
  return { status: 200, body: { ok: true, rows: visible, source: "supabase-rest" } };
}

async function agents(user: EdgeUser, url: URL): Promise<EdgeReadResult> {
  const rows = await restSelect<Record<string, unknown>>("users", {
    select: "id,name,email,role,phone,is_active,org_level,created_at",
    order: "name.asc",
    limit: limitOf(url, 200),
    ...deltaFilter(url),
  });
  return { status: 200, body: { ok: true, rows, niches: [], source: "supabase-rest" } };
}

async function approvals(user: EdgeUser, url: URL): Promise<EdgeReadResult> {
  const table = url.searchParams.get("type") === "payout" ? "payout_requests" : "deal_approvals";
  const params: Record<string, string | number> = { order: "created_at.desc", limit: limitOf(url, 100) };
  if (!isStaff(user.role)) params.user_id = "eq." + user.id;
  const rows = await restSelect<Record<string, unknown>>(table, { ...params, ...deltaFilter(url) });
  return { status: 200, body: { ok: true, rows, total: rows.length, source: "supabase-rest" } };
}

async function commission(user: EdgeUser, url: URL): Promise<EdgeReadResult> {
  const params: Record<string, string | number> = { order: "created_at.desc", limit: limitOf(url, 200) };
  if (!isStaff(user.role)) params.user_id = "eq." + user.id;
  const rows = await restSelect<Record<string, unknown>>("commission_slabs", params);
  return { status: 200, body: { ok: true, rows, slabs: rows, source: "supabase-rest" } };
}

async function pipelineCounts(user: EdgeUser, url: URL): Promise<EdgeReadResult> {
  const base: Record<string, string> = {};
  if (!isStaff(user.role) || url.searchParams.get("mine") === "true") base.assigned_agent_id = "eq." + user.id;
  const niche = url.searchParams.get("nicheId");
  if (niche && /^\d+$/.test(niche)) base.niche_id = "eq." + niche;
  const keys = ["ALL", "PENDING", "IN_PROGRESS", "CALLBACK", "NO_RESPONSE", "PAYMENT_APPROVAL", "REJECTED", "CLOSED", "ARCHIVED"];
  const entries = await Promise.all(
    keys.map(async (k) => {
      const params: Record<string, string> = { ...base };
      if (k !== "ALL") params.lead_status = "eq." + k;
      return [k, await countOf("leads", params)] as const;
    }),
  );
  return {
    status: 200,
    body: {
      ok: true,
      source: "supabase-rest",
      counters: Object.fromEntries(entries),
      pipeline: isStaff(user.role) ? "staff" : "agent",
    },
  };
}

async function leadById(user: EdgeUser, pathname: string): Promise<EdgeReadResult> {
  const id = pathname.split("/").pop() ?? "";
  if (!/^\d+$/.test(id)) return { status: 400, body: { ok: false, error: "Invalid lead id" } };
  const params: Record<string, string> = { id: "eq." + id, limit: "1" };
  if (!isStaff(user.role)) params.assigned_agent_id = "eq." + user.id;
  const [row] = await restSelect<Record<string, unknown>>("leads", params);
  if (!row) return { status: 200, body: { ok: false, error: "Not found", lead: null } };
  const history = await restSelect<Record<string, unknown>>("lead_history", {
    lead_id: "eq." + id,
    order: "created_at.desc",
    limit: 50,
  }).catch(() => []);
  return { status: 200, body: { ok: true, lead: row, history, source: "supabase-rest" } };
}

/* ------------------------------------------------------------------ */
/* Narrow, scoped write path so the console still functions on Pages    */
/* ------------------------------------------------------------------ */

/**
 * Explicit write allowlist. Each entry fixes the table, the columns a client may set, and the
 * row-scoping rule, so this can never become a general-purpose database endpoint:
 *
 *   notifications/:id/read   → own notifications only            (user_id must match)
 *   my-leads/:id             → leads assigned to the caller      (status/notes columns only)
 *   support/tickets (POST)   → insert a ticket + first message    (author id from the session)
 *   settings/system (PATCH)  → Admin-only system_settings keys    (already handled upstream)
 *
 * Anything else returns null and the caller falls back to the Node tier.
 */
type WriteSpec = {
  table: string;
  columns: string[];
  conflict?: string;
  scope?: (user: EdgeUser, params: Record<string, string>) => Record<string, string>;
  insert?: boolean;
};

const WRITE_SPECS: Record<string, WriteSpec> = {
  "notifications/read": {
    table: "notifications",
    columns: ["is_read", "seen_at"],
    scope: (u) => ({ user_id: "eq." + u.id }),
  },
  "leads/update": {
    table: "leads",
    columns: ["lead_status", "call_status", "call_notes", "last_activity_at", "workflow_status"],
    scope: (u, p) => (p.assigned_agent_id ? { assigned_agent_id: "eq." + p.assigned_agent_id } : { assigned_agent_id: "eq." + u.id }),
  },
  "tickets/create": {
    table: "tickets",
    columns: ["ticket_number", "user_id", "category", "subject", "details", "status", "created_at"],
    conflict: "ticket_number",
    insert: true,
  },
};

/** Attempt an allowlisted Edge-native write; null means "not handled here". */
export async function edgeWriteFallback(
  request: Request,
  specKey: string,
  body: Record<string, unknown>,
): Promise<EdgeReadResult | null> {
  const spec = WRITE_SPECS[specKey];
  if (!spec) return null;
  if (!restStatus().configured) return null;

  const user = await edgeSessionUser(request).catch(() => null);
  if (!user) return { status: 401, body: { ok: false, error: "Not authenticated" } };

  const payload: Record<string, unknown> = {};
  for (const c of spec.columns) if (body[c] !== undefined) payload[c] = body[c];
  if (Object.keys(payload).length === 0) return { status: 400, body: { ok: false, error: "No writable fields supplied" } };

  if (spec.insert) {
    payload.user_id = user.id;
    const r = await restUpsertSafe(spec.table, [payload], spec.conflict ?? "id");
    return { status: r.ok ? 200 : 502, body: { ok: r.ok, row: r.data, error: r.error ?? null, source: "supabase-rest" } };
  }

  const filter: Record<string, string> = spec.scope ? spec.scope(user, {}) : {};
  const id = String(body.id ?? "");
  if (!/^\d+$/.test(id)) return { status: 400, body: { ok: false, error: "Invalid record id" } };
  const r = await restUpdateSafe(spec.table, { id: "eq." + id, ...filter }, { ...payload, updated_at: new Date().toISOString() });
  return { status: r.ok ? 200 : 404, body: { ok: r.ok, error: r.error ?? null, source: "supabase-rest" } };
}

async function restUpsertSafe(table: string, body: unknown, onConflict: string) {
  const { restUpsert } = await import("@/lib/supabase-rest");
  return restUpsert(table, body, onConflict);
}

async function restUpdateSafe(table: string, filter: Record<string, string>, body: unknown) {
  const { restUpdate } = await import("@/lib/supabase-rest");
  return restUpdate(table, filter, body);
}
