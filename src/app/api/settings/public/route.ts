/**
 * GET /api/settings/public — Edge-native.
 *
 * Order of preference:
 *   1. the Postgres worker (full fidelity, identical payload to the Node deployment);
 *   2. Supabase PostgREST, read directly from this Edge isolate — so a Cloudflare Pages
 *      deployment with no Node tier and no INTERNAL_ORIGIN still serves real settings.
 *
 * Always answers JSON: { ok:true, flags } or { ok:false, error, sources } — never a crash,
 * never an empty body.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { proxyToNode } from "@/lib/edge-bridge";
import { restPublicFlags, restStatus } from "@/lib/supabase-rest";
import { verifySessionCookie } from "@/lib/edge-auth";

export async function GET(request: Request) {
  const detail: string[] = [];

  try {
    const res = await proxyToNode(request, "/api/internal/pg" + new URL(request.url).pathname.replace(/^\/api/, ""));
    if (res.ok) {
      const ct = res.headers.get("content-type") ?? "";
      if (ct.includes("json")) return res;
      detail.push("worker answered non-JSON");
    } else {
      detail.push(`worker HTTP ${res.status}`);
    }
  } catch (e) {
    detail.push(`worker unreachable (${e instanceof Error ? e.message : String(e)})`);
  }

  const status = restStatus();
  if (!status.configured) {
    return Response.json(
      { ok: false, error: "No settings source reachable", detail, rest: status.reason ?? "not configured" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const id = await verifySessionCookie(request).catch(() => null);
    const flags = await restPublicFlags(id ? { role: null } : undefined);
    return Response.json(
      { ok: true, flags, source: "supabase-rest", detail },
      { status: 200, headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return Response.json(
      { ok: false, error: `Supabase REST read failed: ${e instanceof Error ? e.message : String(e)}`, detail },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
