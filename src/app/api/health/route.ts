/**
 * GET /api/health — Edge-native, safe to probe from Cloudflare Pages.
 *
 * Answers JSON describing every data path this deployment can actually see: the Postgres
 * worker (when a Node tier exists), Supabase PostgREST (works on the Edge with no Vercel)
 * and Turso. Never throws, never returns an empty body — platform health checks and the
 * Admin panel both read this.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { proxyToNode } from "@/lib/edge-bridge";
import { restDiagnostics } from "@/lib/supabase-rest";

export async function GET(request: Request) {
  const out: Record<string, unknown> = {
    ok: true,
    service: "auto-growth-systems",
    runtime: "edge",
    at: new Date().toISOString(),
    env: {
      DATABASE_URL: Boolean(process.env.DATABASE_URL),
      AUTH_SECRET: (process.env.AUTH_SECRET ?? "").trim().length >= 16,
      NEXT_PUBLIC_SUPABASE_URL: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
      SUPABASE_SERVICE_ROLE_KEY: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      TURSO_DATABASE_URL: Boolean(process.env.TURSO_DATABASE_URL),
      INTERNAL_ORIGIN: Boolean(process.env.INTERNAL_ORIGIN),
      CF_PAGES: Boolean(process.env.CF_PAGES),
      VERCEL: Boolean(process.env.VERCEL),
    },
  };

  try {
    const res = await proxyToNode(request, "/api/internal/pg/health");
    const ct = res.headers.get("content-type") ?? "";
    out.worker = ct.includes("json") ? { reachable: res.ok, status: res.status } : { reachable: false, status: res.status };
  } catch (e) {
    out.worker = { reachable: false, error: e instanceof Error ? e.message : String(e) };
  }

  try {
    out.rest = await restDiagnostics();
  } catch (e) {
    out.rest = { configured: false, users: false, settings: false, detail: e instanceof Error ? e.message : String(e) };
  }

  const healthy = (out.worker as { reachable?: boolean })?.reachable || ((out.rest as { users?: boolean })?.users ?? false);
  out.database = healthy ? "up" : "unreachable";
  out.ok = Boolean(healthy);
  if (!healthy) {
    out.error =
      "No Postgres path is reachable. On Cloudflare Pages either set SUPABASE_SERVICE_ROLE_KEY (Edge reads via PostgREST) or INTERNAL_ORIGIN (Node worker tier).";
  }
  return Response.json(out, { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } });
}
