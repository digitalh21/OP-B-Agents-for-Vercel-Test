/**
 * GET /api/request-counts — one live read for every request badge (Edge runtime).
 *
 * Feeds the colour-coded circular badges on "Lead Submissions" and "Approvals
 * Center" (sidebar menus AND inner tabs) from a single aggregate, so a tab, its
 * rows and the sidebar can never disagree. Read-only; the Supabase/Turso work
 * happens in the Node bridge, authenticated by the same session cookie.
 */
import { NextResponse } from "next/server";
import { edgeSessionUser } from "@/lib/edge-auth";
import { bridgeOp } from "@/lib/edge-bridge";

export const runtime = "edge";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const res = await bridgeOp<Record<string, unknown>>(request, "requestCounts");
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ ...res.data, storage: "supabase" });
}
