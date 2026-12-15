import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { HttpError } from "./auth";
import { tursoConfigured } from "@/lib/turso";
import { insertAudit, systemAudit } from "@/lib/turso-audit";

export function ok<T>(data: T, init?: number) {
  return NextResponse.json(data as Record<string, unknown> | T, { status: init ?? 200 });
}

export function fail(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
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
