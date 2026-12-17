import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = "edge";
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

export async function GET(request: Request) {
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  return proxyToNode(request, PG_ROUTE);
}

export async function POST(request: Request) {
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  return proxyToNode(request, PG_ROUTE);
}

export async function PATCH(request: Request) {
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  return proxyToNode(request, PG_ROUTE);
}

export async function DELETE(request: Request) {
  const auth = await ensureStaff(request);
  if (!auth.ok) return auth.res;
  if (auth.user.role !== "ADMIN") return jsonError("Only ADMIN can delete templates", 403);
  return proxyToNode(request, PG_ROUTE);
}
