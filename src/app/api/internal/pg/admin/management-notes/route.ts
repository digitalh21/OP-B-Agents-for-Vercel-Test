export const runtime = "nodejs";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { managementNotes } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, methodNotAllowed, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { logAdminAudit } from "@/lib/activity-log";
import { assertWritable } from "@/lib/read-only";
import {
  canUseManagementNotes,
  isNoteCommand,
  isNoteEntityType,
  type ManagementNote,
} from "@/lib/management-notes";

export const dynamic = "force-dynamic";

/**
 * /api/admin/management-notes — Management-Only Private Notes & Commands.
 *
 * STRICT PRIVACY: every verb first checks the SESSION role. Agents (and any
 * non-management role) get a 403 and the rows are never serialised for them —
 * this is enforced here, not in the UI.
 *
 *   GET    ?entityType=&entityId=  → notes for that entity (management only)
 *   POST   → add a note / command
 *   PATCH  → edit a note
 *   DELETE ?id=                    → remove a note
 */

const rowToNote = (r: typeof managementNotes.$inferSelect): ManagementNote => ({
  id: r.id,
  entityType: r.entityType,
  entityId: r.entityId ?? "",
  noteText: r.noteText ?? "",
  commandType: r.commandType ?? "NOTE",
  createdByName: r.createdByName ?? null,
  createdByRole: r.createdByRole ?? null,
  createdAt: r.createdAt ? new Date(r.createdAt).toISOString() : new Date().toISOString(),
  updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : new Date().toISOString(),
});

export async function GET(request: Request) {
  try {
    const user = await requireUser();
    // Hard server-side gate: agents never receive management notes.
    if (!canUseManagementNotes(user.role)) return fail("Management notes are restricted to management roles", 403);
    await ensureTables();

    const url = new URL(request.url);
    const entityType = url.searchParams.get("entityType") ?? "";
    const entityId = url.searchParams.get("entityId") ?? "";
    if (entityType && !isNoteEntityType(entityType)) return fail("Unknown entity type", 422);

    const rows = entityType
      ? await db
          .select()
          .from(managementNotes)
          .where(entityId ? and(eq(managementNotes.entityType, entityType), eq(managementNotes.entityId, entityId)) : eq(managementNotes.entityType, entityType))
          .orderBy(desc(managementNotes.id))
          .limit(200)
      : await db.select().from(managementNotes).orderBy(desc(managementNotes.id)).limit(200);

    return ok({ ok: true, notes: rows.map(rowToNote) });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    if (!canUseManagementNotes(user.role)) return fail("Management notes are restricted to management roles", 403);
    const blocked = await assertWritable(user);
    if (blocked) return blocked;
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const entityType = String(body.entityType ?? "");
    if (!isNoteEntityType(entityType)) return fail("Unknown entity type", 422);
    const entityId = String(body.entityId ?? "").trim().slice(0, 120);
    const noteText = String(body.noteText ?? "").trim().slice(0, 4000);
    const commandType = String(body.commandType ?? "NOTE");
    if (noteText.length < 2) return fail("Write a note (min 2 characters)", 422);
    if (!isNoteCommand(commandType)) return fail("Unknown command type", 422);

    const [created] = await db
      .insert(managementNotes)
      .values({
        entityType,
        entityId,
        noteText,
        commandType,
        createdBy: user.id,
        createdByName: user.name ?? null,
        createdByRole: user.role,
      })
      .returning();

    void logAdminAudit({
      admin: { id: user.id, name: user.name ?? "Management", role: user.role },
      action: "MANAGEMENT_NOTE_ADDED",
      targetType: entityType,
      targetId: entityId || entityType,
      detail: `${commandType}: ${noteText.slice(0, 160)}`,
      meta: { entityType, entityId, commandType },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, note: rowToNote(created!) }, 201);
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser();
    if (!canUseManagementNotes(user.role)) return fail("Management notes are restricted to management roles", 403);
    const blocked = await assertWritable(user);
    if (blocked) return blocked;
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = Number(body.id ?? 0);
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid note id", 422);
    const [row] = await db.select().from(managementNotes).where(eq(managementNotes.id, id)).limit(1);
    if (!row) return fail("Note not found", 404);

    const updates: Partial<typeof managementNotes.$inferInsert> = { updatedAt: new Date() };
    if (typeof body.noteText === "string" && body.noteText.trim().length >= 2) updates.noteText = body.noteText.trim().slice(0, 4000);
    if (typeof body.commandType === "string" && isNoteCommand(body.commandType)) updates.commandType = body.commandType;

    const [updated] = await db.update(managementNotes).set(updates).where(eq(managementNotes.id, id)).returning();
    return ok({ ok: true, note: rowToNote(updated!) });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireUser();
    if (!canUseManagementNotes(user.role)) return fail("Management notes are restricted to management roles", 403);
    const blocked = await assertWritable(user);
    if (blocked) return blocked;
    await ensureTables();

    let id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    if (!Number.isInteger(id) || id <= 0) {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      id = Number(body.id ?? 0);
    }
    if (!Number.isInteger(id) || id <= 0) return fail("Invalid note id", 422);
    await db.delete(managementNotes).where(eq(managementNotes.id, id));
    return ok({ ok: true, deleted: id });
  } catch (error) {
    return handleError(error);
  }
}

export const PUT = PATCH;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" } });
}

export function HEAD() {
  return methodNotAllowed(["GET", "POST", "PUT", "PATCH", "DELETE"], "HEAD");
}
