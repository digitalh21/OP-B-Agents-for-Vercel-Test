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
