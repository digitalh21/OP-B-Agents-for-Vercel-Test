/** Local copy of methodNotAllowed() — importing @/lib/api would drag `pg`
 * (via src/db) into this Edge handler’s module graph, which Cloudflare Pages rejects. */
const methodNotAllowed = (allowed: string[] = ["GET", "POST"], method?: string) =>
  NextResponse.json(
    { ok: false, error: `Method ${method ?? ""} not allowed. Allowed: ${allowed.join(", ")}` },
    { status: 405 },
  );
import { NextResponse } from "next/server";
import { edgeSessionUser } from "@/lib/edge-auth";
import { proxyToNode } from "@/lib/edge-bridge";
import { safeJson } from "@/lib/safe-json";

export const runtime = "edge";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PG_ROUTE = "/api/internal/pg/admin-sync-now";

type RouteFn = (...args: any[]) => Promise<Response>;
const safe = (fn: RouteFn): RouteFn => async (...args: any[]) => {
  try {
    return await fn(...args);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
};

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`Request timed out after ${ms}ms`)), ms)),
  ]);
}

async function _GET(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ ok: false, error: "Not authenticated" }, { status: 401 });
  if (user.role !== "ADMIN" && user.role !== "HR") {
    return NextResponse.json({ ok: false, error: "Only ADMIN or HR can run a sync" }, { status: 403 });
  }

  // Fast status response (<2s). Full sync runs on POST.
  try {
    const res = await withTimeout(proxyToNode(request, PG_ROUTE), 4000);
    return res;
  } catch (err: any) {
    return NextResponse.json({
      ok: true,
      connected: false,
      mode: "status",
      error: err?.message || "Status check timed out",
      checkedAt: new Date().toISOString(),
    }, { status: 200 });
  }
}

async function _POST(request: Request) {
  const user = await edgeSessionUser(request);
  if (!user) return NextResponse.json({ ok: false, error: "Not authenticated" }, { status: 401 });
  if (user.role !== "ADMIN" && user.role !== "HR") {
    return NextResponse.json({ ok: false, error: "Only ADMIN or HR can run a sync" }, { status: 403 });
  }

  try {
    // Bounded proxy to internal node handler.
    const res = await withTimeout(proxyToNode(request, PG_ROUTE), 15000);
    // The Node handler returns a richer, step-based payload. Normalise it into
    // the SyncResult shape the Admin card renders so its tiles show real values
    // (and `healthy` / `problems` are always present — never `undefined`).
    const raw = (await safeJson(res)) as Record<string, any>;
    if (raw.ok === false || raw?.error) {
      return NextResponse.json(
        { ok: false, error: String(raw?.error ?? "Sync failed"), timeout: false },
        { status: res.ok ? 200 : 502 },
      );
    }
    const problems = Array.isArray(raw.problems) ? raw.problems : Array.isArray(raw.env?.problems) ? raw.env.problems : [];
    const skipped = raw.skipped === true || raw.mode === "status";
    const db = raw.supabase?.db ?? (raw.supabase?.connected ? { ok: true, tables: (raw.supabase.tablesVerified ?? []).length } : {});
    const envSupabase = raw.env?.supabase ?? {};
    const envB2 = raw.env?.b2 ?? {};
    const payload = {
      ok: true,
      syncedAt: raw.syncedAt ?? new Date().toISOString(),
      durationMs: Number(raw.durationMs ?? 0),
      schemaSync: { ok: Boolean(raw.schemaOk), ms: 0, error: null },
      supabase: {
        db: {
          ok: Boolean(db.ok),
          ms: db.ms ?? null,
          host: db.host ?? null,
          server: db.server ?? null,
          tables: Number(db.tables ?? 0),
          poolMax: Number(raw.env?.database?.poolMax ?? 0),
          error: db.error ?? null,
        },
        auth: {
          ok: Boolean(envSupabase.projectUrl),
          ms: null,
          status: null,
          projectUrl: envSupabase.projectUrl ?? null,
          ref: envSupabase.ref ?? null,
          error: null,
        },
      },
      env: {
        ok: problems.length === 0,
        runtime: "nodejs",
        problems,
        databaseHost: raw.env?.database?.poolerHost ?? null,
        vars: undefined,
      },
      b2: {
        ok: Boolean(envB2.configured),
        ms: null,
        bucket: envB2.bucket ?? null,
        region: envB2.region ?? "—",
        error: null,
      },
      turso: { ok: Boolean(raw.tursoOk ?? raw.turso?.connected), connected: Boolean(raw.turso?.connected) },
      // true when the Node handler short-circuited because a sync just ran —
      // the card then keeps its current result and only refreshes the stamp.
      skipped,
      problems,
      healthy: Boolean(raw.ok) && raw.schemaOk !== false && raw.tursoOk !== false && problems.length === 0,
    };
    return NextResponse.json(payload, { status: 200 });
  } catch (err: any) {
    const msg = err?.message || String(err);
    const isTimeout = /timed out/i.test(msg);
    // A proxy timeout is reported as a normal JSON payload (HTTP 200, ok:false)
    // instead of a 504: the browser gets a readable message and the card shows
    // a toast rather than a gateway error page.
    return NextResponse.json(
      { ok: false, error: isTimeout ? `Sync timed out — ${msg}` : msg, timeout: isTimeout },
      { status: isTimeout ? 200 : 500 }
    );
  }
}

export const GET = safe(_GET as RouteFn);
export const POST = safe(_POST as RouteFn);

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "POST"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["GET", "POST"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "POST"], req?.method);
}
