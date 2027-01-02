/**
 * GET /api/agent/reporting — the signed-in user's reporting line (Edge runtime).
 *
 * Only the levels the Admin ticked in "Profile Visibility Settings" are
 * returned (Agents & HR -> Org Hierarchy & Tree). An unchecked level is omitted
 * entirely — no name, no role label — so the agent portal can never show a
 * hidden manager. The Postgres read happens in the Node bridge.
 */
import { NextResponse } from "next/server";
import { edgeSessionUser } from "@/lib/edge-auth";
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
  const res = await bridgeOp<{ visibility: unknown; reporting: unknown[] }>(request, "agentReporting");
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res.data);
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);

export async function POST() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}
