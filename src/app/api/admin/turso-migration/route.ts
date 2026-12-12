/**
 * /api/admin/turso-migration — "Turso Storage Offload & Migration".
 *
 *   GET            live Supabase vs Turso row counts + purge readiness
 *   POST migrate   copy historical Audit Trail + Support rows into Turso
 *   POST purge     delete the already-migrated rows from Supabase and VACUUM
 *
 * Node runtime by design: the migration reads and deletes through `pg`, which
 * the Edge runtime cannot host. The Turso side is plain HTTP.
 */
import { logAdminAudit } from "@/lib/activity-log";
import { fail, handleError, ok } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { migrateToTurso, migrationStatus, purgeFromSupabase } from "@/lib/turso-migration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  try {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN" && staff.role !== "HR") return fail("Only ADMIN or HR can view the Turso migration status", 403);
    return ok(await migrationStatus());
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const admin = await requireStaff();
    if (admin.role !== "ADMIN") return fail("Only an Administrator can migrate or purge data", 403);

    const body = (await request.json().catch(() => ({}))) as { action?: string };
    const actor = { id: admin.id, name: admin.name, role: admin.role };

    if (body.action === "migrate") {
      const run = await migrateToTurso();
      await logAdminAudit({
        admin: actor,
        action: "TURSO_MIGRATION_RUN",
        targetType: "turso_migration",
        targetId: "audit+support",
        detail: `Copied ${run.audit.audit_logs.inserted + run.audit.admin_audit_logs.inserted + run.audit.profile_activity_logs.inserted} audit row(s) and ${run.support.ticketsInserted} ticket(s) into Turso`,
        meta: { audit: run.audit, support: run.support, durationMs: run.durationMs },
        request,
      });
      return ok({ action: "migrate", ...run });
    }

    if (body.action === "purge") {
      const status = await migrationStatus();
      if (!status.turso.connected) return fail("Turso is not reachable — refusing to purge anything from Supabase", 409);
      if (!status.ready.purge) return fail("Turso does not yet hold every Supabase row — run “Migrate Existing Data” first.", 409);

      const run = await purgeFromSupabase();
      await logAdminAudit({
        admin: actor,
        action: "SUPABASE_PURGE_RUN",
        targetType: "turso_migration",
        targetId: "audit+support",
        detail: `Purged ${run.audit.audit_logs.deleted + run.audit.admin_audit_logs.deleted + run.audit.profile_activity_logs.deleted} migrated audit row(s) and ${run.support.ticketsDeleted} closed ticket(s) from Supabase`,
        meta: { audit: run.audit, support: run.support, vacuum: run.vacuum, durationMs: run.durationMs },
        request,
      });
      return ok({ action: "purge", ...run });
    }

    return fail("Unknown action — expected \"migrate\" or \"purge\"", 400);
  } catch (error) {
    return handleError(error);
  }
}
