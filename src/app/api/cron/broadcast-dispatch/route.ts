import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";

export const runtime = "edge";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PG_ROUTE = "/api/internal/pg/broadcast-dispatch";

export async function POST(request: Request) {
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
