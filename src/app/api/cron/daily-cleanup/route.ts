import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = 'edge';
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/daily-cleanup";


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
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!isStaffRole(user.role)) return NextResponse.json({ error: "Staff access required" }, { status: 403 });
  return proxyToNode(request, PG_ROUTE);
}

async function _POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!isStaffRole(user.role)) return NextResponse.json({ error: "Staff access required" }, { status: 403 });
  return proxyToNode(request, PG_ROUTE);
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);
export const POST = safe(_POST as RouteFn);

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST"] }, { status: 200, headers: { Allow: "GET, POST, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST"] }, { status: 200, headers: { Allow: "GET, POST, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST"] }, { status: 200, headers: { Allow: "GET, POST, OPTIONS" } });
}
