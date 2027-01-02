/**
 * GET / DELETE /api/admin/audit-logs — Audit Trail on Turso (Edge runtime).
 *
 * Every read, filter, search, export and delete runs against
 * `turso_audit_logs` over HTTP — no Postgres, no native bindings, so the route
 * runs unchanged on Vercel Edge and Cloudflare Pages.
 *
 * When TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are not set the request is
 * forwarded untouched to the Postgres implementation
 * (`/api/internal/pg/audit-logs`), so the Audit Trail keeps working until the
 * Turso variables are configured.
 *
 * Response shapes are identical to the Postgres route, so the Audit Trail UI
 * needs no behavioural changes.
 */
import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";
import { tursoConfigured } from "@/lib/turso";
import {
  AUDIT_SOURCES,
  ADMIN_SOURCE,
  PROFILE_SOURCE,
  adminAudit,
  countAuditForDelete,
  deleteAudit,
  exportAuditCsv,
  insertAudit,
  listAudit,
  type AuditFilters,
  type AuditSource,
} from "@/lib/turso-audit";

export const runtime = 'edge';
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_RE = new RegExp(`^(${AUDIT_SOURCES.join("|")}):.+$`);

const parseIntOr = (value: string | null, fallback: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

function clientIp(request: Request): string | null {
  const fwd = request.headers.get("x-forwarded-for");
  return (fwd?.split(",")[0] ?? request.headers.get("x-real-ip") ?? "").trim() || null;
}

function readFilters(url: URL): Omit<AuditFilters, "sources"> {
  const actorIds = url.searchParams
    .getAll("actorIds")
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v) => UUID_RE.test(v));
  const actorIdRaw = url.searchParams.get("actorId");
  const leadId = parseIntOr(url.searchParams.get("leadId"), 0);
  return {
    actorId: actorIdRaw && UUID_RE.test(actorIdRaw) ? actorIdRaw : null,
    actorIds,
    action: url.searchParams.get("action") ?? "",
    from: url.searchParams.get("from") || null,
    to: url.searchParams.get("to") || null,
    leadId: leadId > 0 ? leadId : null,
    q: (url.searchParams.get("q") ?? "").trim() || null,
  };
}


type RouteFn = (...args: any[]) => Promise<Response>;
const safe = (fn: RouteFn): RouteFn => async (...args: any[]) => {
  try {
    return await fn(...args);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
};

async function _GET(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, "/api/internal/pg/audit-logs");
  try {
    const user = await edgeSessionUser(request);
    if (!user) return jsonError("Not authenticated", 401);
    if (!isStaffRole(user.role)) return jsonError("Staff access required", 403);

    const url = new URL(request.url);
    const mode = (url.searchParams.get("source") ?? "system").trim().toLowerCase() === "admin" ? "admin" : "system";
    const page = parseIntOr(url.searchParams.get("page"), 1);
    const pageSize = Math.min(parseIntOr(url.searchParams.get("pageSize"), 50), 200);
    const logSourceRaw = (url.searchParams.get("logSource") ?? "all").trim().toLowerCase();
    const logSource = logSourceRaw === "admin" || logSourceRaw === "profile" ? logSourceRaw : "all";
    const filters = readFilters(url);

    if (url.searchParams.get("format") === "csv") {
      const csv = await exportAuditCsv({ mode, filters });
      const stamp = new Date().toISOString().slice(0, 10);
      return new Response(csv, {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="audit-trail-${mode}-${stamp}.csv"`,
          "cache-control": "no-store",
        },
      });
    }

    const result = await listAudit({ mode, page, pageSize, logSource, filters });
    return NextResponse.json({
      source: mode,
      ...result,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(result.total / pageSize)),
      logSource,
      storage: "turso",
    });
  } catch (error) {
    console.error("[audit-logs/turso]", error);
    return jsonError(error instanceof Error ? error.message : "Audit trail unavailable", 500);
  }
}

/**
 * DELETE — Audit Trail "Clear Audit History" / "Delete Selected Logs".
 *
 * Only log rows are touched. Ids are Turso ids (`<source>:<id>`); the legacy
 * numeric `adminIds` / `profileIds` lists are accepted and upgraded.
 * A tombstone describing the purge is written to the admin trail FIRST.
 */
async function _DELETE(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, "/api/internal/pg/audit-logs");
  try {
    const user = await edgeSessionUser(request);
    if (!user) return jsonError("Not authenticated", 401);
    if (user.role !== "ADMIN") return jsonError("Only an Administrator can delete audit history", 403);

    const body = (await request.json().catch(() => ({}))) as {
      ids?: unknown;
      from?: string;
      to?: string;
      actions?: unknown;
      actorId?: string;
      actorIds?: unknown;
      sources?: unknown;
      preview?: boolean;
      adminIds?: unknown;
      profileIds?: unknown;
    };

    const ids = new Set<string>();
    if (Array.isArray(body.ids)) for (const v of body.ids) if (typeof v === "string" && ID_RE.test(v)) ids.add(v);
    const legacy = (values: unknown, source: AuditSource) => {
      if (!Array.isArray(values)) return;
      for (const v of values) if (Number.isInteger(Number(v)) && Number(v) > 0) ids.add(`${source}:${Number(v)}`);
    };
    legacy(body.adminIds, ADMIN_SOURCE);
    legacy(body.profileIds, PROFILE_SOURCE);

    const actions = Array.isArray(body.actions) ? body.actions.map((a) => String(a).trim()).filter((a) => a && a !== "ALL") : [];
    const actorId = body.actorId && UUID_RE.test(body.actorId) ? body.actorId : null;
    const actorIds = Array.isArray(body.actorIds) ? body.actorIds.map((v) => String(v)).filter((v) => UUID_RE.test(v)) : [];
    const fromDate = body.from ? new Date(body.from) : null;
    const toDate = body.to ? new Date(body.to) : null;
    if (body.from && (!fromDate || Number.isNaN(fromDate.getTime()))) return jsonError("From Date is not valid", 422);
    if (body.to && (!toDate || Number.isNaN(toDate.getTime()))) return jsonError("To Date is not valid", 422);
    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) return jsonError("From Date must not be after To Date", 422);

    const requested = Array.isArray(body.sources)
      ? body.sources.map((s) => String(s)).filter((s): s is AuditSource => (AUDIT_SOURCES as readonly string[]).includes(s))
      : [];
    // With explicit ids the source list is unnecessary (ids carry their source);
    // otherwise keep the historical default of the system log only.
    const sources: AuditSource[] = requested.length ? requested : ids.size ? [...AUDIT_SOURCES] : ["audit_logs"];

    if (ids.size === 0 && !fromDate && !toDate && actions.length === 0 && !actorId && actorIds.length === 0) {
      return jsonError("Choose rows, a date range, action types or a user — refusing to purge the entire history with no criteria", 422);
    }

    const criteria: AuditFilters = {
      sources,
      ids: ids.size ? [...ids] : undefined,
      actions: actions.length ? actions : undefined,
      actorId,
      actorIds: actorIds.length ? actorIds : undefined,
      from: fromDate ? fromDate.toISOString() : null,
      to: toDate ? toDate.toISOString() : null,
    };

    if (body.preview) {
      const preview = await countAuditForDelete(criteria);
      return NextResponse.json({ preview: true, ...preview, sources });
    }
    const preview = await countAuditForDelete(criteria);
    if (preview.total === 0) return NextResponse.json({ deleted: 0, ...preview, sources, note: "Nothing matched those criteria" });

    await insertAudit(
      adminAudit({
        adminId: user.id,
        adminName: user.name,
        adminRole: user.role,
        action: "AUDIT_HISTORY_PURGED",
        targetType: "audit_history",
        targetId: sources.join(","),
        detail: `Purged ${preview.total} audit history row(s) from ${sources.join(", ")}`,
        meta: {
          counts: preview.counts,
          total: preview.total,
          criteria: {
            ids: [...ids].slice(0, 200),
            actions,
            actorId: actorId ?? null,
            actorIds,
            from: criteria.from ?? null,
            to: criteria.to ?? null,
          },
        },
        ipAddress: clientIp(request),
        userAgent: request.headers.get("user-agent")?.slice(0, 300) ?? null,
      }),
    );

    const deleted = await deleteAudit(criteria);
    return NextResponse.json({ deleted: deleted.total, ...deleted, sources, tombstone: "AUDIT_HISTORY_PURGED", storage: "turso" });
  } catch (error) {
    console.error("[audit-logs/turso] delete", error);
    return jsonError(error instanceof Error ? error.message : "Delete failed", 500);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, DELETE, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);
export const DELETE = safe(_DELETE as RouteFn);

export async function POST() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "DELETE"] }, { status: 200, headers: { Allow: "GET, DELETE, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "DELETE"] }, { status: 200, headers: { Allow: "GET, DELETE, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "DELETE"] }, { status: 200, headers: { Allow: "GET, DELETE, OPTIONS" } });
}
