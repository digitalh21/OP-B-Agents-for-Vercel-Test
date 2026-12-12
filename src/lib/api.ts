import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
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
 * Central system-audit writer (logins, lead changes, approvals, tickets, …).
 *
 * Turso is the system of record: every event is appended to `turso_audit_logs`
 * over HTTP. Postgres is used only when Turso is not configured, or as an
 * emergency spillover when a Turso write fails, so an event is never lost.
 */
export async function audit(entry: {
  actorId?: string | null;
  actorRole?: string | null;
  leadId?: number | null;
  action: string;
  detail?: string;
  meta?: Record<string, unknown>;
}) {
  if (tursoConfigured()) {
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
      return;
    } catch (e) {
      console.error("[audit] Turso append failed — spilling to Postgres:", e instanceof Error ? e.message : e);
    }
  }
  await db.insert(auditLogs).values({
    actorId: entry.actorId ?? null,
    actorRole: entry.actorRole ?? null,
    leadId: entry.leadId ?? null,
    action: entry.action,
    detail: entry.detail ?? null,
    meta: entry.meta ?? null,
  });
}

export function parseIntOr(value: string | null | undefined, fallback: number) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
