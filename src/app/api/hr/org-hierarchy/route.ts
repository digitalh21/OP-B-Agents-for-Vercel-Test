/**
 * /api/hr/org-hierarchy — Org Hierarchy & Tree (Edge runtime).
 *
 * Public surface runs on the Edge runtime; the Postgres work (profiles.role /
 * profiles.reports_to + users fallback) happens in the Node bridge, which
 * re-authenticates the caller from the same session cookie and enforces
 * Admin/HR for writes.
 */
import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { bridgeOp } from "@/lib/edge-bridge";

export const runtime = 'edge';
export const dynamic = "force-dynamic";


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
  const res = await bridgeOp<Record<string, unknown>>(request, "orgHierarchy");
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ ...res.data, storage: "supabase" });
}

async function _POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (user.role !== "ADMIN" && user.role !== "HR") {
    return NextResponse.json({ error: "Only Admin or HR can change the hierarchy" }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as { updates?: unknown; visibility?: unknown };
  const res = await bridgeOp<Record<string, unknown>>(request, "orgHierarchySave", {
    updates: Array.isArray(body.updates) ? body.updates : [],
    visibility: body.visibility,
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ ...res.data, storage: "supabase" });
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
