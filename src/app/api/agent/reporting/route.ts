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

export const runtime = "edge";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const res = await bridgeOp<{ visibility: unknown; reporting: unknown[] }>(request, "agentReporting");
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res.data);
}
