import { NextResponse } from "next/server";
import { tursoOffloadEnabled } from "@/lib/turso-gate";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { HttpError } from "./auth";
import { tursoConfigured } from "@/lib/turso";
import { insertAudit, systemAudit } from "@/lib/turso-audit";

/**
 * Serialises a success payload.
 *
 * ok(null) / ok(undefined) used to send a literal null body, and every consumer that
 * then read payload?.error or payload.rows crashed with
 * "Cannot read properties of null (reading 'error')". A bare null carries no
 * information anyway, so it becomes { ok: true }; arrays and objects are untouched
 * because callers already accept both shapes.
 */
export function ok<T>(data: T, init?: number) {
  const payload = data === null || data === undefined ? { ok: true } : data;
  return NextResponse.json(payload as Record<string, unknown> | T, {
    status: init ?? 200,
    headers: { "cache-control": "no-store" },
  });
}

export function fail(message: string, status = 400, extra?: Record<string, unknown>) {
  // `ok: false` is included on every failure so a client can branch on one flag;
  // `extra` lets a route add context (e.g. { readOnly: true } on a 403).
  return NextResponse.json({ ok: false, error: message, ...(extra ?? {}) }, { status });
}

/**
 * JSON answer for a verb an endpoint does not implement.
 *
 * The project rule is ZERO 405s and zero plain-text bodies: an unsupported
 * verb answers HTTP 200 with `{ ok: false, error, allow }` so a probing client
 * (or an old cached bundle) always receives structured JSON it can read, and
 * the `Allow` header still documents the supported methods. Next.js's own
 * default would be an empty 405 response.
 */
export function methodNotAllowed(allow: string[], received?: string) {
  const list = allow.length > 0 ? allow : ["GET"];
  return NextResponse.json(
    {
      ok: false,
      error: `Method ${received ?? "requested verb"} is not supported by this endpoint. Allowed: ${list.join(", ")}.`,
      allow: list,
    },
    { status: 200, headers: { Allow: `${list.join(", ")}, OPTIONS` } },
  );
}

export function handleError(error: unknown) {
  if (error instanceof HttpError) return fail(error.message, error.status);
  console.error("[api]", error);
  const message = error instanceof Error ? error.message : "Unexpected server error";
  return fail(message, 500);
}

/** 60s cache so a burst of events from one request costs a single users lookup. */
const actorNameCache = new Map<string, { name: string | null; at: number }>();

async function actorName(actorId: string | null | undefined): Promise<string | null> {
  if (!actorId) return null;
  const hit = actorNameCache.get(actorId);
  if (hit && Date.now() - hit.at < 60_000) return hit.name;
  const [row] = await db.select({ name: users.name }).from(users).where(eq(users.id, actorId)).limit(1);
  const name = row?.name ?? null;
  actorNameCache.set(actorId, { name, at: Date.now() });
  return name;
}

/**
 * Central system-audit writer (logins, lead changes, approvals, tickets, cron runs…).
 *
 * DIRECT-TO-TURSO: every event is appended straight to `turso_audit_logs` via
 * `@libsql/client/web` and is NEVER first-written to Supabase. Postgres audit
 * tables are no longer a write target (or an automatic spillover) for new
 * activity logs; historical Supabase rows remain readable through the
 * migration tooling only. Fail-open: a Turso outage logs an error but never
 * turns the business mutation into a 500.
 */
export async function audit(entry: {
  actorId?: string | null;
  actorRole?: string | null;
  leadId?: number | null;
  action: string;
  detail?: string;
  meta?: Record<string, unknown>;
}) {
  if (!tursoConfigured()) {
    console.error("[audit] Turso not configured (TURSO_DATABASE_URL/TURSO_AUTH_TOKEN) — activity log skipped (no Supabase write)");
    return;
  }
  // Admin Control Panel → Turso offload switch (paused cleanly when OFF).
  if (!(await tursoOffloadEnabled())) return;
  // BOUNDED + FAIL-OPEN: tursoRun already caps the write at TURSO_TIMEOUT_MS (4s,
  // AbortController), and this wrapper additionally swallows the timeout so a slow
  // libSQL region can never delay — or fail — the business mutation that called it.
  try {
    const name = await actorName(entry.actorId).catch(() => null);
    await insertAudit(
      systemAudit({
        actorId: entry.actorId ?? null,
        actorName: name,
        actorRole: entry.actorRole ?? null,
        action: entry.action,
        detail: entry.detail ?? null,
        meta: entry.meta ?? null,
        leadId: entry.leadId ?? null,
      }),
    );
  } catch (e) {
    console.error("[audit] Turso append failed (no Supabase fallback):", e instanceof Error ? e.message : e);
  }
}

export function parseIntOr(value: string | null | undefined, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
