export const runtime = "nodejs";
/**
 * GET /api/admin/schema-health — Database Schema & Table Health Checklist.
 *
 * Node runtime (needs `pg` for information_schema/pg_trigger). Read-only: it
 * reports whether every table/column/trigger the app relies on exists, plus the
 * live Turso table row counts. `/api/admin/sync-now` is the repair path.
 */
import { fail, handleError, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { schemaHealth } from "@/lib/schema-health";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN" && staff.role !== "HR" && staff.role !== "MANAGER") {
      return fail("Staff access required", 403);
    }
    return ok(await schemaHealth());
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

/**
 * Any verb other than GET answers with a JSON explanation (HTTP 200) instead of
 * a 405 — the project rule is zero plain-text / 405 responses, and a client that
 * probes with the wrong verb should still get a readable JSON body.
 */
function unsupported(method: string) {
  return ok({
    ok: false,
    error: `Use GET /api/admin/schema-health to run the read-only schema check (received ${method}).`,
    allow: ["GET", "OPTIONS"],
  });
}

export function POST() {
  return unsupported("POST");
}
export function PUT() {
  return unsupported("PUT");
}
export function PATCH() {
  return unsupported("PATCH");
}
export function DELETE() {
  return unsupported("DELETE");
}
