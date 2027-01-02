/**
 * GET /api/sync/delta?module=&since= — Cloudflare-native delta sync.
 *
 * Only rows with `updated_at > last_synced_at` come back, so a refresh after the first load
 * transfers the changes and nothing else. It runs entirely inside the Edge isolate through
 * Supabase PostgREST (a `gt` filter on an indexed timestamp column), which means it works on
 * Cloudflare Pages with no Node tier and no INTERNAL_ORIGIN — deliberately NOT delegated to
 * the Postgres workers, which were never written to honour a `updatedSince` parameter.
 *
 * Always answers JSON: `{ ok, module, table, count, rows, watermark, source, delta }`.
 * An unknown module, an unparseable timestamp or a missing REST config produces `ok:false`
 * with an explanation and an empty `rows` array, so the caller can fall back to a full read.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { edgeSessionUser } from "@/lib/edge-auth";
import { restSelect, restStatus } from "@/lib/supabase-rest";

/** module -> Supabase table, sort and row cap. */
const DELTA_TABLES: Record<string, { table: string; order: string; max: number }> = {
  settings: { table: "system_settings", order: "key.asc", max: 400 },
  featureFlags: { table: "system_settings", order: "key.asc", max: 400 },
  tickets: { table: "tickets", order: "created_at.desc", max: 200 },
  ticketMessages: { table: "ticket_messages", order: "created_at.asc", max: 500 },
  audit: { table: "audit_logs", order: "created_at.desc", max: 200 },
  adminAudit: { table: "admin_audit_logs", order: "created_at.desc", max: 200 },
  profileActivity: { table: "profile_activity_logs", order: "created_at.desc", max: 200 },
  notifications: { table: "notifications", order: "created_at.desc", max: 200 },
  leads: { table: "leads", order: "updated_at.desc", max: 500 },
  researchLeads: { table: "research_leads", order: "updated_at.desc", max: 500 },
  ribbon: { table: "ribbon_displays", order: "created_at.desc", max: 50 },
};

/** Accepts 2026-01-31 or a full ISO timestamp; rejects anything that could break the filter. */
const SINCE_RE = /^\d{4}-\d{2}-\d{2}([T ][0-9:.+Z-]{0,30})?$/;

export async function GET(request: Request) {
  const user = await edgeSessionUser(request).catch(() => null);
  if (!user) return Response.json({ ok: false, error: "Not authenticated", rows: [] }, { status: 401 });

  const url = new URL(request.url);
  const module = String(url.searchParams.get("module") ?? "").trim();
  const since = String(url.searchParams.get("since") ?? "").trim();

  const target = DELTA_TABLES[module];
  if (!target) {
    return Response.json(
      { ok: false, error: "Unknown module", module, available: Object.keys(DELTA_TABLES), rows: [] },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  if (since && !SINCE_RE.test(since)) {
    return Response.json({ ok: false, error: "Invalid since timestamp", since, rows: [] }, { status: 400 });
  }
  if (!restStatus().configured) {
    return Response.json(
      { ok: false, error: "Supabase REST is not configured on this host", module, rows: [], watermark: since || null },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const params: Record<string, string | number> = { order: target.order, limit: target.max };
  if (since) params.updated_at = "gt." + since;

  try {
    const rows = await restSelect<Record<string, unknown>>(target.table, params);
    let watermark = since || null;
    for (const row of rows) {
      const v = (row.updated_at ?? row.created_at) as string | undefined;
      if (typeof v === "string" && (!watermark || v > watermark)) watermark = v;
    }
    return Response.json(
      {
        ok: true,
        module,
        table: target.table,
        count: rows.length,
        rows,
        watermark,
        source: "supabase-rest",
        delta: Boolean(since),
      },
      { status: 200, headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return Response.json(
      {
        ok: false,
        module,
        error: e instanceof Error ? e.message : String(e),
        rows: [],
        watermark: since || null,
      },
      { status: 200, headers: { "cache-control": "no-store" } },
    );
  }
}
