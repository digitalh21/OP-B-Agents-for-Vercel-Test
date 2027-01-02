import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = 'edge';
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PG_ROUTE = "/api/internal/pg/broadcast-dispatch";


type RouteFn = (...args: any[]) => Promise<Response>;
const safe = (fn: RouteFn): RouteFn => async (...args: any[]) => {
  try {
    return await fn(...args);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
};

async function _POST(request: Request) {
  const secret = (process.env.CRON_SECRET ?? "").trim();
  const header = request.headers.get("authorization") ?? "";
  if (secret && header === `Bearer ${secret}`) {
    return proxyToNode(request, PG_ROUTE);
  }
  const user = await edgeSessionUser(request);
  if (!user) {
    return NextResponse.json(
      { error: "Not authorized — sign in as staff or send Authorization: Bearer <CRON_SECRET>" },
      { status: 401 },
    );
  }
  if (!isStaffRole(user.role)) return NextResponse.json({ error: "Staff access required" }, { status: 403 });
  return proxyToNode(request, PG_ROUTE);
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
}

export const POST = safe(_POST as RouteFn);

export async function GET() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}
