import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/daily-cleanup";

export async function GET(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!isStaffRole(user.role)) return NextResponse.json({ error: "Staff access required" }, { status: 403 });
  return proxyToNode(request, PG_ROUTE);
}

export async function POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  if (!isStaffRole(user.role)) return NextResponse.json({ error: "Staff access required" }, { status: 403 });
  return proxyToNode(request, PG_ROUTE);
}
