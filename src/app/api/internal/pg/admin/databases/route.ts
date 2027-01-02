export const runtime = "nodejs";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { databaseConnections } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { isEngine, maskProfile } from "@/lib/multi-db";
import { toProfile } from "@/lib/db-profiles";
import { databaseUrl } from "@/lib/env";
import { tursoEnvStatus } from "@/lib/turso";

export const dynamic = "force-dynamic";

/**
 * /api/admin/databases — CRUD for the Multi-Database registry.
 *
 *  GET    → masked profiles (credentials NEVER leave the server)
 *  POST   → create a profile
 *  PATCH  → update a profile (blank url/token keeps the stored secret)
 *  DELETE → remove a profile (?id=)
 *
 * Every verb is wrapped in try/catch and always answers JSON (never 405:
 * the whole method surface is implemented, plus OPTIONS).
 */

const jsonFail = (message: string, status = 400) => fail(message, status);

/** Seeds the registry from the live environment the first time it is opened. */
async function ensureSeeded(): Promise<void> {
  const existing = await db.select({ id: databaseConnections.id }).from(databaseConnections).limit(1);
  if (existing.length > 0) return;
  const seeds: Array<typeof databaseConnections.$inferInsert> = [];
  const dbUrl = databaseUrl();
  if (dbUrl) {
    seeds.push({
      nickname: "Primary Supabase Postgres",
      engine: "supabase_postgres",
      envKey: "DATABASE_URL",
      notes: "Live application database (seed from the environment).",
    });
  }
  const turso = tursoEnvStatus();
  if (turso.configured) {
    seeds.push({
      nickname: "Turso Audit (libSQL)",
      engine: "turso_libsql",
      envKey: "TURSO_DATABASE_URL",
      notes: "turso_audit_logs offload target (seed from the environment).",
    });
  }
  if (seeds.length > 0) await db.insert(databaseConnections).values(seeds);
}

export async function GET() {
  try {
    const staff = await requireStaff();
    await ensureTables();
    await ensureSeeded();
    const rows = await db.select().from(databaseConnections).orderBy(asc(databaseConnections.id));
    const profiles = rows.map((row) => ({ ...maskProfile(toProfile(row)), updatedAt: row.updatedAt?.toISOString() ?? null }));
    return ok({ profiles, canEdit: staff.role === "ADMIN" });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return jsonFail("Only an Admin can manage database profiles", 403);
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const nickname = String(body.nickname ?? "").trim();
    const engine = String(body.engine ?? "");
    const envKey = String(body.envKey ?? "").trim() || null;
    const url = String(body.url ?? "").trim() || null;
    const authToken = String(body.authToken ?? "").trim() || null;

    if (nickname.length < 2) return jsonFail("Nickname must be at least 2 characters", 422);
    if (nickname.length > 80) return jsonFail("Nickname is too long (max 80 characters)", 422);
    if (!isEngine(engine)) return jsonFail("Unknown engine — choose Supabase PostgreSQL or Turso libSQL", 422);
    if (!envKey && !url) return jsonFail("Provide a connection URL or an environment variable name", 422);
    if (url && !/^(postgres(ql)?|libsql|https?):\/\//i.test(url)) return jsonFail("Connection URL must start with postgresql:// or libsql://", 422);

    const [created] = await db
      .insert(databaseConnections)
      .values({ nickname, engine, url, authToken, envKey, notes: String(body.notes ?? "").trim() || null })
      .returning();
    return ok({ ok: true, profile: maskProfile(toProfile(created!)) });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return jsonFail("Only an Admin can manage database profiles", 403);
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = Number(body.id ?? 0);
    if (!Number.isInteger(id) || id <= 0) return jsonFail("Invalid profile id", 422);

    const [row] = await db.select().from(databaseConnections).where(eq(databaseConnections.id, id)).limit(1);
    if (!row) return jsonFail("Database profile not found", 404);

    const updates: Partial<typeof databaseConnections.$inferInsert> = { updatedAt: new Date() };
    if (typeof body.nickname === "string" && body.nickname.trim()) updates.nickname = body.nickname.trim().slice(0, 80);
    if (typeof body.engine === "string" && isEngine(body.engine)) updates.engine = body.engine;
    // Blank connection fields mean "keep the stored value": the edit form
    // intentionally renders secrets and URLs empty (they are never sent to the
    // browser), so submitting it untouched must not wipe the credentials.
    if (typeof body.url === "string" && body.url.trim()) updates.url = body.url.trim();
    if (typeof body.authToken === "string" && body.authToken.trim()) updates.authToken = body.authToken.trim();
    if (typeof body.envKey === "string" && body.envKey.trim()) updates.envKey = body.envKey.trim();
    if (typeof body.notes === "string") updates.notes = body.notes.trim() || null;

    const [updated] = await db.update(databaseConnections).set(updates).where(eq(databaseConnections.id, id)).returning();
    return ok({ ok: true, profile: maskProfile(toProfile(updated!)) });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return jsonFail("Only an Admin can manage database profiles", 403);
    await ensureTables();

    const id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    if (!Number.isInteger(id) || id <= 0) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const bodyId = Number(body.id ?? 0);
      if (!Number.isInteger(bodyId) || bodyId <= 0) return jsonFail("Invalid profile id", 422);
      await db.delete(databaseConnections).where(eq(databaseConnections.id, bodyId));
      return ok({ ok: true, deleted: bodyId });
    }
    await db.delete(databaseConnections).where(eq(databaseConnections.id, id));
    return ok({ ok: true, deleted: id });
  } catch (error) {
    return handleError(error);
  }
}

/** PUT behaves exactly like PATCH (no 405 for a mis-configured client). */
export const PUT = PATCH;

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" } });
}
