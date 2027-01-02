export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { ok, handleError } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { ensureSeed } from "@/lib/seed";
import { panelStats } from "@/lib/stats-sources";
import { tursoEnvStatus } from "@/lib/turso";

/**
 * POST/GET /api/internal/pg/admin-stats — per-table counts, each in its own query,
 * each with a Turso fallback, so no missing table can fail the response.
 */
export async function GET(request: Request) {
  try {
    await ensureSeed();
    await requireStaff();
    const stats = await panelStats();
    return ok({ ...stats, turso: tursoEnvStatus() });
  } catch (error) {
    // handleError answers JSON { ok:false, error } — never an empty body.
    return handleError(error);
  }
}

export const POST = GET;
