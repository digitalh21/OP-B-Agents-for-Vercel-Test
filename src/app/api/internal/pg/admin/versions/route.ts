export const runtime = "nodejs";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { appVersions } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, ok } from "@/lib/api";
import { requireStaff, requireUser } from "@/lib/auth";
import { logAdminAudit } from "@/lib/activity-log";
import {
  isReleaseType,
  isValidVersionNumber,
  normalizeVersionNumber,
  parseChanges,
  sortVersions,
  type AppVersion,
} from "@/lib/app-version";
import { invalidateSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * /api/admin/versions — App Version & Release History.
 *
 *  GET    → every version (Admin/HR) or published versions only (everyone else)
 *  POST   → create a version            (ADMIN)
 *  PATCH  → edit / publish / unpublish  (ADMIN)
 *  DELETE → remove a version ?id= or {id} (ADMIN)
 *  PUT    → same as POST/PATCH (no 405 for a mis-configured client)
 *
 * Every mutation writes an audit row straight to Turso (`turso_audit_logs`).
 * All verbs are wrapped in try/catch and answer JSON only.
 */

const nf = (message: string, status = 400) => fail(message, status);

/** Hard deadline for one request — a slow pooler can never produce a 504. */
const REQUEST_TIMEOUT_MS = 4_000;

class RouteTimeout extends Error {
  constructor(label: string) {
    super(`${label} did not finish within 4 seconds — please try again`);
    this.name = "RouteTimeout";
  }
}

function withDeadline<T>(promise: Promise<T>, label: string, ms = REQUEST_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race<T>([
    promise.finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new RouteTimeout(label)), ms);
    }),
  ]);
}

/**
 * Runs one handler body under the 4s deadline. A timeout (or any unexpected
 * throw) becomes a JSON payload with HTTP 200 + `ok:false`, so the client gets
 * a readable message instead of a gateway error page and no 504 is ever emitted.
 */
async function guard(label: string, run: () => Promise<Response>): Promise<Response> {
  try {
    return await withDeadline(run(), label);
  } catch (error) {
    if (error instanceof RouteTimeout) return ok({ ok: false, error: error.message, timeout: true });
    return handleError(error);
  }
}

function rowToVersion(row: typeof appVersions.$inferSelect): AppVersion {
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    releaseTitle: row.releaseTitle ?? "",
    releaseType: isReleaseType(row.releaseType) ? row.releaseType : "minor",
    releaseDate: row.releaseDate ? new Date(row.releaseDate).toISOString() : new Date().toISOString(),
    summary: row.summary ?? "",
    changes: parseChanges(row.changes),
    status: row.status === "draft" ? "draft" : "published",
    createdByName: row.createdByName ?? null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
  };
}

export async function GET() {
  return guard("GET /api/admin/versions", async () => {
    const user = await requireUser();
    await ensureTables();
    const isStaff = user.role === "ADMIN" || user.role === "HR" || user.role === "MANAGER";
    const rows = await db.select().from(appVersions).orderBy(desc(appVersions.releaseDate), desc(appVersions.id));
    const all = sortVersions(rows.map(rowToVersion));
    const list = isStaff ? all : all.filter((v) => v.status === "published");
    const active = list.find((v) => v.status === "published") ?? null;
    return ok({
      versions: list,
      active,
      counts: {
        total: all.length,
        published: all.filter((v) => v.status === "published").length,
        draft: all.filter((v) => v.status === "draft").length,
      },
      canEdit: user.role === "ADMIN",
    });
  });
}

async function createVersion(request: Request) {
  const staff = await requireStaff();
  if (staff.role !== "ADMIN") return nf("Only an Admin can publish app versions", 403);
  await ensureTables();

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const versionNumber = normalizeVersionNumber(String(body.versionNumber ?? ""));
  const releaseTitle = String(body.releaseTitle ?? "").trim();
  const releaseType = String(body.releaseType ?? "minor").toLowerCase();
  const summary = String(body.summary ?? "").trim();
  const changes = parseChanges(body.changes);
  const status = body.status === "draft" ? "draft" : "published";
  const rawDate = String(body.releaseDate ?? "").trim();
  const releaseDate = rawDate && !Number.isNaN(new Date(rawDate).getTime()) ? new Date(rawDate) : new Date();

  if (!isValidVersionNumber(versionNumber)) return nf("Version number must look like v2.4.0", 422);
  if (releaseTitle.length < 2) return nf("Release title must be at least 2 characters", 422);
  if (releaseTitle.length > 140) return nf("Release title is too long (max 140 characters)", 422);
  if (!isReleaseType(releaseType)) return nf("Release type must be Major, Minor, Patch or Hotfix", 422);
  if (summary.length > 2000) return nf("Summary is too long (max 2000 characters)", 422);
  if (changes.length === 0) return nf("Add at least one change entry", 422);

  const existing = await db.select({ id: appVersions.id }).from(appVersions).where(eq(appVersions.versionNumber, versionNumber)).limit(1);
  if (existing.length > 0) return nf(`${versionNumber} already exists — edit that entry instead`, 409);

  const [created] = await db
    .insert(appVersions)
    .values({
      versionNumber,
      releaseTitle,
      releaseType,
      releaseDate,
      summary,
      changes,
      status,
      createdBy: staff.id,
      createdByName: staff.name ?? null,
    })
    .returning();

  invalidateSettings();
  void logAdminAudit({
    admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
    action: status === "published" ? "APP_VERSION_PUBLISHED" : "APP_VERSION_DRAFTED",
    targetType: "app_version",
    targetId: versionNumber,
    detail: `${versionNumber} — ${releaseTitle} (${releaseType}, ${changes.length} change entries, ${status})`,
    meta: { versionNumber, releaseType, status, changes: changes.length },
    request,
  }).catch(() => undefined);

  return ok({ ok: true, version: rowToVersion(created!) });
}

async function updateVersion(request: Request) {
  const staff = await requireStaff();
  if (staff.role !== "ADMIN") return nf("Only an Admin can edit app versions", 403);
  await ensureTables();

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const id = Number(body.id ?? 0);
  if (!Number.isInteger(id) || id <= 0) return nf("Invalid version id", 422);
  const [row] = await db.select().from(appVersions).where(eq(appVersions.id, id)).limit(1);
  if (!row) return nf("Version not found", 404);

  const updates: Partial<typeof appVersions.$inferInsert> = { updatedAt: new Date() };
  if (typeof body.versionNumber === "string" && body.versionNumber.trim()) {
    const vn = normalizeVersionNumber(body.versionNumber);
    if (!isValidVersionNumber(vn)) return nf("Version number must look like v2.4.0", 422);
    if (vn !== row.versionNumber) {
      const clash = await db.select({ id: appVersions.id }).from(appVersions).where(eq(appVersions.versionNumber, vn)).limit(1);
      if (clash.length > 0) return nf(`${vn} already exists`, 409);
    }
    updates.versionNumber = vn;
  }
  if (typeof body.releaseTitle === "string" && body.releaseTitle.trim()) updates.releaseTitle = body.releaseTitle.trim().slice(0, 140);
  if (typeof body.releaseType === "string") {
    if (!isReleaseType(body.releaseType)) return nf("Release type must be Major, Minor, Patch or Hotfix", 422);
    updates.releaseType = body.releaseType;
  }
  if (typeof body.summary === "string") updates.summary = body.summary.trim().slice(0, 2000);
  if (body.changes !== undefined) {
    const changes = parseChanges(body.changes);
    if (changes.length === 0) return nf("Add at least one change entry", 422);
    updates.changes = changes;
  }
  if (typeof body.releaseDate === "string" && body.releaseDate.trim()) {
    const d = new Date(body.releaseDate);
    if (Number.isNaN(d.getTime())) return nf("Invalid release date", 422);
    updates.releaseDate = d;
  }
  if (body.status === "draft" || body.status === "published") updates.status = body.status;

  const [updated] = await db.update(appVersions).set(updates).where(eq(appVersions.id, id)).returning();
  invalidateSettings();

  const action =
    body.status && body.status !== row.status
      ? body.status === "published"
        ? "APP_VERSION_PUBLISHED"
        : "APP_VERSION_UNPUBLISHED"
      : "APP_VERSION_UPDATED";
  void logAdminAudit({
    admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
    action,
    targetType: "app_version",
    targetId: updated!.versionNumber,
    detail: `${updated!.versionNumber} — ${updated!.releaseTitle} (${updated!.releaseType}, ${updated!.status})`,
    meta: { id, previousStatus: row.status, status: updated!.status },
    request,
  }).catch(() => undefined);

  return ok({ ok: true, version: rowToVersion(updated!) });
}

export async function POST(request: Request) {
  return guard("POST /api/admin/versions", () => createVersion(request));
}

export async function PATCH(request: Request) {
  return guard("PATCH /api/admin/versions", () => updateVersion(request));
}

export async function DELETE(request: Request) {
  return guard("DELETE /api/admin/versions", async () => {
    const staff = await requireStaff();
    if (staff.role !== "ADMIN") return nf("Only an Admin can delete app versions", 403);
    await ensureTables();

    let id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    if (!Number.isInteger(id) || id <= 0) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      id = Number(body.id ?? 0);
    }
    if (!Number.isInteger(id) || id <= 0) return nf("Invalid version id", 422);
    const [row] = await db.select().from(appVersions).where(eq(appVersions.id, id)).limit(1);
    if (!row) return nf("Version not found", 404);

    await db.delete(appVersions).where(eq(appVersions.id, id));
    invalidateSettings();
    void logAdminAudit({
      admin: { id: staff.id, name: staff.name ?? "Admin", role: staff.role },
      action: "APP_VERSION_DELETED",
      targetType: "app_version",
      targetId: row.versionNumber,
      detail: `Deleted ${row.versionNumber} — ${row.releaseTitle}`,
      meta: { id, status: row.status },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, deleted: id });
  });
}

/** PUT behaves like POST (create) — no 405 for a mis-configured client. */
export const PUT = POST;

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" } });
}
