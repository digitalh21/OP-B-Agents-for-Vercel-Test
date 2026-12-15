import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/research-leads/send";

export async function POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!isStaffRole(user.role)) return NextResponse.json({ error: "Staff access required", status: 403 }, { status: 403 });
  return proxyToNode(request, PG_ROUTE);
}
