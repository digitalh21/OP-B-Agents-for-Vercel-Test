import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = 'edge';
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/broadcasts";

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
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
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  // Manage mode is staff-only; the internal route also enforces this.
  const mode = new URL(request.url).searchParams.get("mode") ?? "feed";
  if (mode === "manage" && !isStaffRole(user.role)) return jsonError("Staff only", 403);
  return proxyToNode(request, PG_ROUTE);
}

async function _POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  if (!isStaffRole(user.role)) return jsonError("Staff access required", 403);
  return proxyToNode(request, PG_ROUTE);
}

async function _PATCH(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  if (!isStaffRole(user.role)) return jsonError("Staff access required", 403);
  return proxyToNode(request, PG_ROUTE);
}

async function _PUT(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  return proxyToNode(request, PG_ROUTE);
}

async function _DELETE(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  if (user.role !== "ADMIN") return jsonError("Only ADMIN can delete broadcasts", 403);
  return proxyToNode(request, PG_ROUTE);
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, PUT, DELETE, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);
export const POST = safe(_POST as RouteFn);
export const PATCH = safe(_PATCH as RouteFn);
export const PUT = safe(_PUT as RouteFn);
export const DELETE = safe(_DELETE as RouteFn);
