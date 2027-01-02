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
import { edgeReadFallback } from "@/lib/edge-read-fallback";

export const runtime = 'edge';
export const dynamic = "force-dynamic";


type RouteFn = (...args: any[]) => Promise<Response>;
const safe = (fn: RouteFn): RouteFn => async (...args: any[]) => {
  try {
    return await fn(...args);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
};

async function _GET(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const res = await bridgeOp<Record<string, unknown>>(request, "requestCounts");
  if (!res.ok) {
    /*
     * Cloudflare Pages has no /api/internal/side-effects in this bundle. Instead of returning
     * the bridge error (which left the sidebar badges stuck), serve the identical envelope from
     * Supabase REST inside this Worker — no Node/Vercel origin required.
     */
    const native = await edgeReadFallback(request);
    if (native) {
      return Response.json(native.body, {
        status: native.status,
        headers: { "cache-control": "no-store", "x-ags-data-source": "edge-native" },
      });
    }
    return NextResponse.json({ error: res.error }, { status: res.status });
  }
  return NextResponse.json({ ...res.data, storage: "supabase" });
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);

export async function POST() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET"] }, { status: 200, headers: { Allow: "GET, OPTIONS" } });
}
