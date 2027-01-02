/**
 * /api/settings/system — Edge-native GET + PATCH.
 *
 * Every Admin change (Cache & Load Scheduler, Admin Panel Widget Tree, User Features,
 * Lead Features, Toast/Ribbon, environment/sync config) must land in Supabase, not only in
 * browser storage. The Postgres worker is preferred; when it is not reachable — exactly the
 * Cloudflare Pages case, where the /api/internal/** workers are parked — the write goes to
 * Supabase PostgREST from this isolate, so persistence works with no Vercel and no
 * INTERNAL_ORIGIN.
 *
 * Responses are always JSON: { ok:true, saved } / { ok:false, error }.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { proxyToNode } from "@/lib/edge-bridge";
import { edgeSessionUser } from "@/lib/edge-auth";
import { restDiagnostics, restSetSettings, restSettings } from "@/lib/supabase-rest";
import { fireConfigMirror } from "@/lib/config-turso-mirror";

/** Keys the Admin Control Panel is allowed to persist through this route. */
const ALLOWED = new Set([
  "cache_load_scheduler",
  "admin_widget_tree",
  "toast_style_config",
  "top_ribbon_config",
  "progress_bar_config",
  "digital_id_config",
  "auto_sync_config",
  "role_menu_visibility",
  "platform_pages_layout",
  "nav_layout",
  "notification_role_matrix",
  "profile_hierarchy_visibility",
  "user_features_config",
  "lead_features_config",
  "environment_sync_config",
]);

const MAX_VALUE = 200_000;

async function handle(body: { updates?: Record<string, unknown>; key?: string; value?: unknown }, request: Request) {
  const updates: Record<string, string> = {};
  if (body.key && typeof body.value === "string") updates[body.key] = body.value;
  for (const [k, v] of Object.entries(body.updates ?? {})) if (typeof v === "string") updates[k] = v;

  const keys = Object.keys(updates);
  if (keys.length === 0) return Response.json({ ok: false, error: "Nothing to save" }, { status: 400 });

  const disallowed = keys.filter((k) => !ALLOWED.has(k));
  if (disallowed.length > 0) {
    return Response.json(
      { ok: false, error: `Not writable through this route: ${disallowed.join(", ")}`, allowed: [...ALLOWED] },
      { status: 403 },
    );
  }
  const oversized = keys.filter((k) => updates[k].length > MAX_VALUE);
  if (oversized.length > 0) {
    return Response.json({ ok: false, error: `Payload too large: ${oversized.join(", ")}` }, { status: 413 });
  }

  const user = await edgeSessionUser(request).catch(() => null);

  // 1) prefer the Node worker (it also invalidates the server-side settings cache)
  try {
    const res = await proxyToNode(request, "/api/internal/pg/settings/system");
    const ct = res.headers.get("content-type") ?? "";
    if (ct.includes("json") && (res.ok || res.status < 500)) return res;
  } catch {
    /* fall through to the Edge-native Supabase write */
  }

  // 2) Cloudflare-native write
  const diag = await restDiagnostics();
  if (!diag.configured || (!diag.users && !diag.settings)) {
    return Response.json(
      { ok: false, error: `Neither the Node worker nor Supabase REST is reachable. ${diag.detail}`, code: "no_data_tier" },
      { status: 503 },
    );
  }
  const result = await restSetSettings(updates, user?.id ?? null);
  /*
   * Dual write: the same keys are mirrored into Turso (turso_app_config) over HTTP so the
   * SQLite-first Edge handlers resolve the same cache policy and widget order. Fire and
   * forget — a Turso outage is logged, never surfaced to the Admin's save.
   */
  for (const [key, value] of Object.entries(updates)) fireConfigMirror(key, value, user?.id ?? null);
  return Response.json(
    { ...result, source: "supabase-rest", updated: result.saved, user: user?.email ?? null },
    { status: result.ok ? 200 : 500, headers: { "cache-control": "no-store" } },
  );
}

export async function GET(request: Request) {
  try {
    const res = await proxyToNode(request, "/api/internal/pg/settings/system");
    if (res.ok && (res.headers.get("content-type") ?? "").includes("json")) return res;
  } catch {
    /* REST below */
  }
  const rows = await restSettings();
  if (rows.length === 0) {
    const diag = await restDiagnostics();
    return Response.json({ ok: false, error: `No settings source reachable: ${diag.detail}`, settings: {} }, { status: 503 });
  }
  const settings: Record<string, string> = {};
  for (const r of rows) settings[r.key] = r.value ?? "";
  return Response.json({ ok: true, settings, source: "supabase-rest" }, { headers: { "cache-control": "no-store" } });
}

export async function PATCH(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { updates?: Record<string, unknown>; key?: string; value?: unknown };
  return handle(body, request);
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { updates?: Record<string, unknown>; key?: string; value?: unknown };
  return handle(body, request);
}
