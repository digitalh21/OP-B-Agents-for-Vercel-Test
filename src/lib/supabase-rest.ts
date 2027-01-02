/**
 * supabase-rest.ts — PostgREST over plain fetch. The Cloudflare-native data path.
 *
 * Why this exists: an Edge isolate (Cloudflare Pages via next-on-pages) has no TCP
 * sockets, so `pg` can never run there, and the /api/internal/** Postgres workers are
 * parked on Pages. Supabase already exposes every table over HTTP at
 * <project>/rest/v1/<table>, which IS edge-compatible — one fetch, no Vercel, no
 * INTERNAL_ORIGIN, no second deployment.
 *
 * (The schema must be granted to the API roles; src/db/bootstrap-sql.ts now issues those
 * grants idempotently and /api/sync/edge reports them, because ungranted tables answer
 * 403 "permission denied for table users" and that used to be silent.)
 *
 * Security: only server-side code imports this module — it uses SUPABASE_SERVICE_ROLE_KEY,
 * which must never reach the browser. The client talks to the edge routes below, which in
 * turn use this client.
 */
/**
 * Structural shape of the flags the console shell needs. Declared locally on purpose:
 * importing `PublicFlags` from src/lib/settings would pull that module — and through it
 * `pg` — into the Edge module graph of every route that reads settings REST-first, which
 * is exactly what Cloudflare Pages rejects.
 */
export type RestFlags = Record<string, unknown> & {
  cacheScheduler: SchedulerConfig;
  widgetTree: WidgetTree;
  menuVisibility: MenuVisibility;
  source: "supabase-rest";
};
import { normalizeTree, type WidgetTree } from "@/lib/widget-tree";
import { parseScheduler, type SchedulerConfig } from "@/lib/cache-scheduler";
import { parseMenuVisibility, type MenuVisibility } from "@/lib/menu-visibility";

const encoder = new TextEncoder();

export type RestStatus = {
  configured: boolean;
  host: string | null;
  reason?: string;
};

function creds(): { base: string; key: string } | null {
  const raw = String(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/^["']|["']$/g, "");
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  if (!raw || !key) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/\.supabase\.(co|com|net)$/i.test(u.hostname)) return null;
    return { base: `${u.protocol}//${u.host}`, key };
  } catch {
    return null;
  }
}

export function restStatus(): RestStatus {
  const c = creds();
  if (!c) {
    return {
      configured: false,
      host: null,
      reason: "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are both required",
    };
  }
  return { configured: true, host: new URL(c.base).host };
}

type RestQuery = Record<string, string | number | boolean | undefined>;

/** JSON columns that arrive as text must never take the shell down. */
function safeJsonField<T>(raw: string | undefined, fallback: T): T {
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

async function call<T>(table: string, params: RestQuery, init: RequestInit = {}, timeoutMs = 8_000): Promise<{ ok: boolean; status: number; data: T | null; error: string | null }> {
  const c = creds();
  if (!c) return { ok: false, status: 0, data: null, error: "Supabase REST is not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)" };
  const url = new URL(`/rest/v1/${table}`, c.base);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        apikey: c.key,
        Authorization: `Bearer ${c.key}`,
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    return { ok: true, status: res.status, data: (text ? JSON.parse(text) : null) as T, error: null };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: e instanceof Error ? e.message : String(e) };
  }
}

/** SELECT rows. `columns` defaults to everything. */
export async function restSelect<T>(table: string, params: RestQuery = {}, columns = "*"): Promise<T[]> {
  const r = await call<T[]>(table, { select: columns, ...params });
  return r.ok && Array.isArray(r.data) ? r.data : [];
}

export async function restOne<T>(table: string, params: RestQuery, columns = "*"): Promise<T | null> {
  const rows = await restSelect<T>(table, { limit: 1, ...params }, columns);
  return rows[0] ?? null;
}

/** INSERT ... ON CONFLICT (onConflict) DO UPDATE — returns the written row. */
/**
 * INSERT ... ON CONFLICT (onConflict) DO UPDATE.
 *
 * PostgREST selects the conflict target through the on_conflict QUERY parameter, not a
 * header — passing only the Prefer header silently fell back to the primary key, so an
 * upsert of a helpdesk ticket keyed on ticket_number could insert a duplicate instead of
 * merging. The target is now sent, and DO UPDATE (merge-duplicates) keeps the newer copy.
 */
export async function restUpsert<T>(
  table: string,
  body: unknown,
  onConflict: string,
): Promise<{ ok: boolean; error: string | null; data: T | null }> {
  const params: RestQuery = onConflict ? { on_conflict: onConflict } : {};
  const r = await call<T[]>(table, params, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { Prefer: "resolution=merge-duplicates,return=representation" },
  });
  return {
    ok: r.ok,
    error: r.error,
    data: Array.isArray(r.data) ? ((r.data[0] as T) ?? null) : ((r.data as T) ?? null),
  };
}

/**
 * Edge-safe mirror of a Turso write into Supabase. Used by the Edge helpdesk/audit
 * handlers, which cannot import src/lib/mirror.ts (it holds the pg pool). Fire and
 * forget: a Supabase outage is logged and never fails the user's action.
 */
export function mirrorViaRest(table: string, row: Record<string, unknown>, onConflict: string): void {
  void restUpsert(table, [row], onConflict).then((r) => {
    if (!r.ok) console.error("[mirror] Supabase mirror failed for " + table + ": " + r.error);
  });
}

/** UPDATE ...&<filter> — returns affected rows. */
export async function restUpdate<T>(table: string, filter: RestQuery, body: unknown): Promise<{ ok: boolean; error: string | null; data: T | null }> {
  const r = await call<T[]>(table, filter, { method: "PATCH", body: JSON.stringify(body), headers: { Prefer: "return=representation" } });
  return { ok: r.ok, error: r.error, data: Array.isArray(r.data) ? (r.data[0] as T) ?? null : null };
}

/* ------------------------------------------------------------------ */
/* Domain reads used by the Edge layouts and routes                     */
/* ------------------------------------------------------------------ */

export type RestUser = { id: string; name: string; email: string; role: string; is_active?: boolean | null; phone?: string | null };

/** Session identity lookup by id or email — the Edge replacement for the pg read. */
export async function restUserById(id: string): Promise<RestUser | null> {
  const rows = await restSelect<RestUser>("users", { id: `eq.${id}` }, "id,name,email,role,is_active,phone");
  const u = rows[0];
  return u && u.is_active !== false ? u : null;
}

export async function restUserByEmail(email: string): Promise<RestUser | null> {
  const rows = await restSelect<RestUser>(
    "users",
    { email: `eq.${email.toLowerCase()}`, or: `email.ilike.${encodeURIComponent(email)},email.eq.${encodeURIComponent(email)}` },
    "id,name,email,role,is_active,phone,password_hash",
  );
  return rows[0] ?? null;
}

export type SettingRow = { id?: number; key: string; value: string | null; updated_at: string | null };

/** All settings, or only those changed after `since` (delta sync). */
export async function restSettings(since?: string | null): Promise<SettingRow[]> {
  const params: RestQuery = { select: "key,value,updated_at", order: "key.asc", limit: 400 };
  if (since) params.updated_at = `gt.${since}`;
  return restSelect<SettingRow>("system_settings", params);
}

/** Persist one setting (upsert on the unique key) — used directly from Pages. */
export async function restSetSetting(key: string, value: string, updatedBy?: string | null): Promise<{ ok: boolean; error: string | null }> {
  const existing = await restOne<SettingRow>("system_settings", { key: `eq.${key}` }, "id,key");
  const existingId = (existing as { id?: number } | null)?.id;
  if (typeof existingId === "number") {
    const now = new Date().toISOString();
    let r = await restUpdate("system_settings", { id: `eq.${existingId}` }, {
      value,
      updated_at: now,
      last_synced_at: now,
      ...(updatedBy ? { updated_by: updatedBy } : {}),
    });
    if (r.ok) return { ok: true, error: null };
    // A deployment whose Supabase has not applied the additive ALTER yet must still
    // persist the Admin's change rather than lose it.
    if (/last_synced_at/.test(r.error ?? "")) {
      const retry = await restUpdate("system_settings", { id: `eq.${existingId}` }, {
        value,
        updated_at: now,
        ...(updatedBy ? { updated_by: updatedBy } : {}),
      });
      if (retry.ok) return { ok: true, error: null };
    }
    // fall through to an upsert when the row moved between the reads
  }
  const r = await restUpsert<SettingRow>("system_settings", [{ key, value }], "key");
  return { ok: r.ok, error: r.error };
}

export async function restSetSettings(updates: Record<string, string>, updatedBy?: string | null): Promise<{ ok: boolean; saved: string[]; errors: string[] }> {
  const saved: string[] = [];
  const errors: string[] = [];
  // Sequential on purpose: PostgREST has no multi-statement endpoint, and a partial
  // save must still report exactly which keys landed.
  for (const [key, value] of Object.entries(updates)) {
    const r = await restSetSetting(key, value, updatedBy);
    if (r.ok) saved.push(key);
    else errors.push(`${key}: ${r.error}`);
  }
  return { ok: errors.length === 0, saved, errors };
}

/** Ribbon campaigns, live ones only — the announcement rail on the console. */
export async function restActiveRibbons(): Promise<unknown[]> {
  return restSelect("ribbon_displays", { status: "eq.running", order: "created_at.desc", limit: 20 });
}

/**
 * Build the public flag payload from Supabase rows, using the same PURE parsers as the
 * Node implementation (src/lib/menu-visibility, ui-config, widget-tree, cache-scheduler).
 * One implementation of the parsing, two transports — so Pages and Vercel agree.
 */
export async function restPublicFlags(viewer?: { role?: string | null }): Promise<RestFlags> {
  const rows = await restSettings();
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value ?? "";

  const bool = (key: string, fallback = false): boolean =>
    map[key] === undefined || map[key] === "" ? fallback : map[key] !== "false";

  const [{ parseNavLayout }, ui, roles, presets, matrixMod, fieldsMod] = await Promise.all([
    import("@/lib/nav-layout"),
    import("@/lib/ui-config"),
    import("@/lib/roles"),
    import("@/lib/popup-presets"),
    import("@/lib/notification-matrix"),
    import("@/lib/fields"),
  ]);
  const call = (mod: Record<string, unknown>, name: string, arg: string | undefined, fallback: unknown): unknown => {
    const fn = mod[name];
    if (typeof fn !== "function") return fallback;
    try {
      return (fn as (v: string | undefined) => unknown)(arg);
    } catch {
      return fallback;
    }
  };
  const menuVisibility = parseMenuVisibility(map["role_menu_visibility"] || map["menu_visibility_matrix"]);
  const ribbons = await restActiveRibbons().catch(() => []);
  const versions = await restSelect<{ label?: string; version_number?: string }>("app_versions", {
    status: "eq.published",
    order: "release_date.desc",
    limit: 1,
  }).catch(() => []);

  return {
    source: "supabase-rest",
    menuVisibility,
    navLayout: parseNavLayout(map["platform_pages_layout"] || map["nav_layout"]) ?? [],
    cacheScheduler: parseScheduler(map["cache_load_scheduler"]),
    widgetTree: normalizeTree(map["admin_widget_tree"] || null),
    secureLinks: bool("secure_link_enabled"),
    securityGuard: bool("security_guard_enabled", true),
    liveActivity: bool("live_activity_enabled", true),
    clickQuota: bool("click_quota_enabled"),
    dailyClickQuota: Number(map["daily_click_quota"]) > 0 ? Number(map["daily_click_quota"]) : null,
    agentLeadsLayoutStyle: (map["agent_leads_layout_style"] as never) ?? "classic_split",
    agentOpenLeadTheme: (map["agent_open_lead_theme"] as never) ?? "card_stacked",
    agentLeadFieldOrder: call(fieldsMod, "parseLeadFieldOrder", map["agent_lead_field_order"], []) as never,
    agentProspectInfoOrder: call(fieldsMod, "parseProspectInfoOrder", map["agent_prospect_info_order"], []) as never,
    leadStatusDisplayMode: map["lead_status_display_mode"] === "buttons" ? "buttons" : "dropdown",
    appVersion: String(versions[0]?.label ?? versions[0]?.version_number ?? ""),
    notificationMatrix: call(matrixMod, "parseNotificationMatrix", map["notification_role_matrix"], []) as never,
    autoSyncConfig: call(ui, "parseAutoSyncConfig", map["auto_sync_config"], safeJsonField(map["auto_sync_config"], {})) as never,
    readOnly: false,
    publicIdVerification: map["public_id_verification_enabled"] !== "false",
    /* every field a component dereferences directly must exist — flags.popup.enabled,
       flags.ribbon.mode, flags.digitalId.theme … a partial payload crashes SSR. */
    digitalId: call(ui, "parseDigitalIdConfig", map["digital_id_config"], undefined) as never,
    ribbon: call(ui, "parseRibbonConfig", map["top_ribbon_config"], undefined) as never,
    ribbons,
    progressBar: call(ui, "parseProgressConfig", map["progress_bar_config"], undefined) as never,
    toast: call(ui, "parseToastConfig", map["toast_style_config"], undefined) as never,
    allowEmailChange: bool("allow_email_change", true),
    allowPasswordChange: bool("allow_password_change", true),
    nichesFilterRoles: call(roles, "parseRoleList", map["niches_filter_allowed_roles"], []) as string[],
    userSyncRefreshEnabled: bool("user_sync_refresh_enabled", true),
    leadsheetEditCallStatusEnabled: bool("leadsheet_edit_call_status_enabled", true),
    leadsheetEditPipelineStatusEnabled: bool("leadsheet_edit_pipeline_status_enabled", true),
    leadsheetEditAssignedEnabled: bool("leadsheet_edit_assigned_enabled", true),
    leadsheetEditRoles: call(roles, "parseRoleList", map["leadsheet_edit_roles"], []) as string[],
    timerRoles: call(roles, "parseRoleList", map["timer_enabled_roles"], []) as string[],
    activeTimeTracker: bool("active_time_tracker_enabled", true),
    popup: {
      enabled: bool("popup_enabled"),
      type: map["popup_type"] || "maintenance",
      title: map["popup_title"] ?? "",
      message: map["popup_message"] ?? "",
      theme: String(call(presets, "themeFor", map["popup_theme"], "amber") ?? "amber"),
    },
    viewerRole: viewer?.role ?? null,
  } as unknown as RestFlags;
}

/** Connectivity probe for /api/health and the Admin panel (grants included). */
export async function restDiagnostics(): Promise<{ configured: boolean; host: string | null; users: boolean; settings: boolean; detail: string }> {
  const status = restStatus();
  if (!status.configured) return { configured: false, host: null, users: false, settings: false, detail: status.reason ?? "not configured" };
  const u = await call<unknown[]>("users", { select: "id", limit: 1 });
  const s = await call<unknown[]>("system_settings", { select: "key", limit: 1 });
  return {
    configured: true,
    host: status.host,
    users: u.ok,
    settings: s.ok,
    detail: !u.ok ? `users: ${u.error}` : !s.ok ? `system_settings: ${s.error}` : "PostgREST reachable and granted",
  };
}

/** Cheap HMAC-SHA256 hex (first 32) with Web Crypto — matches edge-auth signing. */
export async function hmacHex(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  let hex = "";
  for (const b of new Uint8Array(sig)) hex += b.toString(16).padStart(2, "0");
  return hex.slice(0, 32);
}
