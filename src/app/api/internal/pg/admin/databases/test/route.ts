export const runtime = "nodejs";
import { fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { loadProfile } from "@/lib/db-profiles";
import { testConnection } from "@/lib/multi-db";

export const dynamic = "force-dynamic";

/**
 * POST /api/admin/databases/test  { id }
 *
 * Opens a real connection to the saved profile, runs the cheapest possible
 * probe (`select version()` / `select sqlite_version()`) and reports latency.
 * Strictly read-only, hard 8s deadline, always JSON.
 */
export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return fail("Only an Admin can test database connections", 403);
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = Number(body.id ?? 0);
    const profile = await loadProfile(id);
    if (!profile) return fail("Database profile not found", 404);
    if (!profile.url) return fail("This profile has no connection URL — check the environment variable name", 422);

    const result = await testConnection(profile);
    return ok({ id: profile.id, nickname: profile.nickname, ...result });
  } catch (error) {
    return handleError(error);
  }
}

/** GET ?id=… — same probe, for clients that cannot send a body. */
export async function GET(request: Request) {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return fail("Only an Admin can test database connections", 403);
    await ensureTables();
    const id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    const profile = await loadProfile(id);
    if (!profile) return fail("Database profile not found", 404);
    if (!profile.url) return fail("This profile has no connection URL — check the environment variable name", 422);
    const result = await testConnection(profile);
    return ok({ id: profile.id, nickname: profile.nickname, ...result });
  } catch (error) {
    return handleError(error);
  }
}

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
