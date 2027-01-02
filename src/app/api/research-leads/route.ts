import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";
import { isManagementRole } from "@/lib/roles";

export const runtime = 'edge';
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/research-leads";

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

async function requireEdgeStaff(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return { ok: false as const, response: jsonError("Not authenticated", 401) };
  if (!isStaffRole(user.role)) return { ok: false as const, response: jsonError("Staff access required", 403) };
  return { ok: true as const, user };
}

async function requireEdgeManagement(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return { ok: false as const, response: jsonError("Not authenticated", 401) };
  if (!isManagementRole(user.role)) {
    return {
      ok: false as const,
      response: jsonError("Only Management roles (Super Admin, Admin, Manager, Team Lead) can return leads to Research", 403),
    };
  }
  return { ok: true as const, user };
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
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

async function _POST(request: Request) {
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

async function _PATCH(request: Request) {
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

async function _DELETE(request: Request) {
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

/**
 * PUT — "Return to Research" / "Return to Research and Assign to SYS".
 * Strictly restricted to Management roles (`Super Admin`, `Admin`, `Manager`, `Team Lead`).
 */
async function _PUT(request: Request) {
  const auth = await requireEdgeManagement(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, DELETE, PUT, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);
export const POST = safe(_POST as RouteFn);
export const PATCH = safe(_PATCH as RouteFn);
export const DELETE = safe(_DELETE as RouteFn);
export const PUT = safe(_PUT as RouteFn);
