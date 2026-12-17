import { NextResponse } from "next/server";
import { edgeSessionUser } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const PG_ROUTE = "/api/internal/pg/broadcasts/comments";

export async function GET(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  return proxyToNode(request, PG_ROUTE);
}

export async function POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  return proxyToNode(request, PG_ROUTE);
}
