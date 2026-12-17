import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/broadcasts";

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  // Manage mode is staff-only; the internal route also enforces this.
  const mode = new URL(request.url).searchParams.get("mode") ?? "feed";
  if (mode === "manage" && !isStaffRole(user.role)) return jsonError("Staff only", 403);
  return proxyToNode(request, PG_ROUTE);
}

export async function POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  if (!isStaffRole(user.role)) return jsonError("Staff access required", 403);
  return proxyToNode(request, PG_ROUTE);
}

export async function PATCH(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  if (!isStaffRole(user.role)) return jsonError("Staff access required", 403);
  return proxyToNode(request, PG_ROUTE);
}

export async function PUT(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  return proxyToNode(request, PG_ROUTE);
}

export async function DELETE(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return jsonError("Not authenticated", 401);
  if (user.role !== "ADMIN") return jsonError("Only ADMIN can delete broadcasts", 403);
  return proxyToNode(request, PG_ROUTE);
}
