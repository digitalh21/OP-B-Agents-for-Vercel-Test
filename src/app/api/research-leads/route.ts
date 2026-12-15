import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";
import { isManagementRole } from "@/lib/roles";

export const runtime = "edge";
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

export async function GET(request: Request) {
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

export async function POST(request: Request) {
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

export async function PATCH(request: Request) {
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

export async function DELETE(request: Request) {
  const auth = await requireEdgeStaff(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}

/**
 * PUT — "Return to Research" / "Return to Research and Assign to SYS".
 * Strictly restricted to Management roles (`Super Admin`, `Admin`, `Manager`, `Team Lead`).
 */
export async function PUT(request: Request) {
  const auth = await requireEdgeManagement(request);
  if (!auth.ok) return auth.response;
  return proxyToNode(request, PG_ROUTE);
}
