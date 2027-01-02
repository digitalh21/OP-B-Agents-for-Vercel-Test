import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = 'edge';
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/broadcasts/templates";

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function ensureStaff(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return { ok: false as const, res: jsonError("Not authenticated", 401) };
  if (!isStaffRole(user.role)) return { ok: false as const, res: jsonError("Staff access required", 403) };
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
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  return proxyToNode(request, PG_ROUTE);
}

async function _POST(request: Request) {
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  return proxyToNode(request, PG_ROUTE);
}

async function _PATCH(request: Request) {
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  return proxyToNode(request, PG_ROUTE);
}

async function _DELETE(request: Request) {
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  if (auth.user.role !== "ADMIN") return jsonError("Only ADMIN can delete templates", 403);
  return proxyToNode(request, PG_ROUTE);
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);
export const POST = safe(_POST as RouteFn);
export const PATCH = safe(_PATCH as RouteFn);
export const DELETE = safe(_DELETE as RouteFn);

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST", "PATCH", "DELETE"] }, { status: 200, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" } });
}
