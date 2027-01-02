export const runtime = "nodejs";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { roadmapComments, roadmapItems, roadmapRequests } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { isStaff, requireUser } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";

export const dynamic = "force-dynamic";

function clean(v: unknown, max: number) {
  return String(v ?? "").trim().slice(0, max);
}
function cleanAttachments(v: unknown) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).map((x: any) => ({
    name: clean(x?.name, 200) || "attachment",
    url: clean(x?.url, 2000),
    type: clean(x?.type, 120),
  })).filter((x) => x.url);
}
function parseDate(v: unknown) {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

export async function GET(request: Request) {
  try {
    await ensureTables().catch(() => undefined);
    const user = await requireUser();
    const staff = isStaff(user.role);
    const url = new URL(request.url);
    const entityType = url.searchParams.get("entityType");
    const entityId = Number(url.searchParams.get("entityId") ?? 0);

    if (entityType && entityId) {
      const comments = await db.select().from(roadmapComments)
        .where(and(eq(roadmapComments.entityType, entityType), eq(roadmapComments.entityId, entityId)))
        .orderBy(desc(roadmapComments.createdAt)).limit(200);
      return ok({ comments });
    }

    const [items, requests] = await Promise.all([
      db.select().from(roadmapItems).orderBy(desc(roadmapItems.updatedAt), desc(roadmapItems.id)).limit(300),
      db.select().from(roadmapRequests).orderBy(desc(roadmapRequests.createdAt), desc(roadmapRequests.id)).limit(300),
    ]);

    // For staff, return all (UI will show pending in queue). For users, return only their requests.
    return ok({
      items: items.filter((i) => staff || (i.isPublished && i.status !== "draft")),
      requests: staff ? requests : requests.filter((r) => r.requestedBy === user.id),
      viewer: { id: user.id, role: user.role, isStaff: staff },
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    await ensureTables().catch(() => undefined);
    const user = await requireUser();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = clean(body.action, 40);

    if (action === "request") {
      const title = clean(body.title, 160);
      const description = clean(body.description, 4000);
      const category = clean(body.category, 60) || "Feature";
      if (title.length < 3) return fail("Title must be at least 3 characters", 422);
      const now = new Date();
      const [row] = await db.insert(roadmapRequests).values({
        title,
        description: description || null,
        category,
        status: "pending",
        releaseDate: parseDate(body.releaseDate),
        attachments: cleanAttachments(body.attachments) as any,
        statusHistory: [{ from: null, to: "pending", by: user.name, byId: user.id, at: now.toISOString() }] as any,
        requestedBy: user.id,
        requestedByName: user.name,
        requestedByRole: user.role,
        updatedAt: now,
      }).returning();
      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_REQUEST_CREATED", detail: title, meta: { requestId: row!.id } });
      return ok({ request: row }, 201);
    }

    if (action === "item") {
      if (!isStaff(user.role)) return fail("Staff access required", 403);
      const title = clean(body.title, 160);
      const description = clean(body.description, 4000);
      const category = clean(body.category, 60) || "Feature";
      const status = ["draft", "planned", "under_development", "completed"].includes(String(body.status)) ? String(body.status) : "planned";
      if (title.length < 3) return fail("Title must be at least 3 characters", 422);
      const now = new Date();
      const [row] = await db.insert(roadmapItems).values({
        title,
        description: description || null,
        category,
        status,
        isPublished: body.isPublished !== false,
        sortOrder: Number(body.sortOrder ?? 0) || 0,
        releaseDate: parseDate(body.releaseDate),
        attachments: cleanAttachments(body.attachments) as any,
        statusHistory: [{ from: null, to: status, by: user.name, byId: user.id, at: now.toISOString() }] as any,
        createdBy: user.id,
        createdByName: user.name,
        completedAt: status === "completed" ? now : null,
        updatedAt: now,
      }).returning();
      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_ITEM_CREATED", detail: title, meta: { itemId: row!.id, status } });
      return ok({ item: row }, 201);
    }

    if (action === "comment") {
      const entityType = clean(body.entityType, 20);
      const entityId = Number(body.entityId ?? 0);
      const msg = clean(body.body, 4000);
      const attachmentUrl = clean(body.attachmentUrl, 2000) || null;
      const attachmentName = clean(body.attachmentName, 200) || null;
      const attachmentType = clean(body.attachmentType, 120) || null;
      if (!["request", "item"].includes(entityType) || !entityId) return fail("entityType and entityId required", 422);
      if (!msg && !attachmentUrl) return fail("Message or attachment required", 422);

      // Access: staff can comment on anything; users can comment on their own requests or published items.
      if (!isStaff(user.role)) {
        if (entityType === "request") {
          const [req] = await db.select({ requestedBy: roadmapRequests.requestedBy }).from(roadmapRequests).where(eq(roadmapRequests.id, entityId)).limit(1);
          if (!req || req.requestedBy !== user.id) return fail("Not permitted", 403);
        } else {
          const [item] = await db.select({ isPublished: roadmapItems.isPublished }).from(roadmapItems).where(eq(roadmapItems.id, entityId)).limit(1);
          if (!item || !item.isPublished) return fail("Not permitted", 403);
        }
      }

      const [row] = await db.insert(roadmapComments).values({
        entityType, entityId, userId: user.id, userName: user.name, userRole: user.role,
        body: msg, attachmentUrl, attachmentName, attachmentType,
      }).returning();
      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_COMMENT_CREATED", detail: `${entityType} #${entityId}`, meta: { entityType, entityId } });
      return ok({ comment: row }, 201);
    }

    return fail("Unknown action", 422);
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureTables().catch(() => undefined);
    const user = await requireUser();
    if (!isStaff(user.role)) return fail("Staff access required", 403);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = clean(body.action, 40);

    if (action === "promote") {
      const requestId = Number(body.requestId ?? 0);
      if (!requestId) return fail("requestId required", 422);
      const [req] = await db.select().from(roadmapRequests).where(eq(roadmapRequests.id, requestId)).limit(1);
      if (!req) return fail("Request not found", 404);
      const status = ["draft", "planned", "under_development", "completed"].includes(String(body.status)) ? String(body.status) : "planned";
      const now = new Date();
      const history = Array.isArray(req.statusHistory) ? [...(req.statusHistory as any[])] : [];
      history.push({ from: req.status, to: "approved", by: user.name, byId: user.id, at: now.toISOString() });

      const [item] = await db.insert(roadmapItems).values({
        title: req.title,
        description: req.description,
        category: req.category,
        status,
        isPublished: true,
        sourceRequestId: req.id,
        releaseDate: req.releaseDate ?? parseDate(body.releaseDate),
        attachments: (req.attachments as any) ?? [],
        statusHistory: [{ from: null, to: status, by: user.name, byId: user.id, at: now.toISOString() }] as any,
        createdBy: user.id,
        createdByName: user.name,
        completedAt: status === "completed" ? now : null,
        updatedAt: now,
      }).returning();

      await db.update(roadmapRequests).set({
        status: "approved",
        reviewedBy: user.id,
        reviewedAt: now,
        promotedItemId: item!.id,
        statusHistory: history as any,
        updatedAt: now,
      }).where(eq(roadmapRequests.id, requestId));

      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_REQUEST_PROMOTED", detail: req.title, meta: { requestId, itemId: item!.id, status } });
      return ok({ item, requestId });
    }

    if (action === "update_item") {
      const id = Number(body.id ?? 0);
      if (!id) return fail("id required", 422);
      const [existing] = await db.select().from(roadmapItems).where(eq(roadmapItems.id, id)).limit(1);
      if (!existing) return fail("Roadmap item not found", 404);

      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof body.title === "string" && body.title.trim()) patch.title = clean(body.title, 160);
      if (typeof body.description === "string") patch.description = clean(body.description, 4000);
      if (typeof body.category === "string") patch.category = clean(body.category, 60) || "Feature";
      if (body.releaseDate !== undefined) patch.releaseDate = parseDate(body.releaseDate);
      if (body.attachments !== undefined) patch.attachments = cleanAttachments(body.attachments) as any;
      if (typeof body.isPublished === "boolean") patch.isPublished = body.isPublished;

      if (typeof body.status === "string" && ["draft", "planned", "under_development", "completed"].includes(body.status)) {
        const nextStatus = body.status;
        if (nextStatus !== existing.status) {
          const history = Array.isArray(existing.statusHistory) ? [...(existing.statusHistory as any[])] : [];
          history.push({ from: existing.status, to: nextStatus, by: user.name, byId: user.id, at: new Date().toISOString() });
          patch.statusHistory = history as any;
          patch.completedAt = nextStatus === "completed" ? new Date() : null;
        }
        patch.status = nextStatus;
      }

      const [row] = await db.update(roadmapItems).set(patch).where(eq(roadmapItems.id, id)).returning();
      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_ITEM_UPDATED", detail: row!.title, meta: { itemId: id, patch: Object.keys(patch) } });
      return ok({ item: row });
    }

    if (action === "update_request") {
      const id = Number(body.requestId ?? 0);
      if (!id) return fail("requestId required", 422);
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof body.title === "string" && body.title.trim()) patch.title = clean(body.title, 160);
      if (typeof body.description === "string") patch.description = clean(body.description, 4000);
      if (body.releaseDate !== undefined) patch.releaseDate = parseDate(body.releaseDate);
      if (body.attachments !== undefined) patch.attachments = cleanAttachments(body.attachments) as any;
      const [row] = await db.update(roadmapRequests).set(patch).where(eq(roadmapRequests.id, id)).returning();
      if (!row) return fail("Request not found", 404);
      return ok({ request: row });
    }

    if (action === "reject_request") {
      const requestId = Number(body.requestId ?? 0);
      if (!requestId) return fail("requestId required", 422);
      const [existing] = await db.select().from(roadmapRequests).where(eq(roadmapRequests.id, requestId)).limit(1);
      if (!existing) return fail("Request not found", 404);
      const now = new Date();
      const history = Array.isArray(existing.statusHistory) ? [...(existing.statusHistory as any[])] : [];
      history.push({ from: existing.status, to: "rejected", by: user.name, byId: user.id, at: now.toISOString() });
      const [row] = await db.update(roadmapRequests).set({ status: "rejected", reviewedBy: user.id, reviewedAt: now, statusHistory: history as any, updatedAt: now }).where(eq(roadmapRequests.id, requestId)).returning();
      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_REQUEST_REJECTED", detail: row!.title, meta: { requestId } });
      return ok({ request: row });
    }

    return fail("Unknown action", 422);
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureTables().catch(() => undefined);
    const user = await requireUser();
    if (!isStaff(user.role)) return fail("Staff access required", 403);
    const url = new URL(request.url);
    const itemId = Number(url.searchParams.get("itemId") ?? 0);
    const requestId = Number(url.searchParams.get("requestId") ?? 0);

    if (itemId) {
      await db.delete(roadmapComments).where(and(eq(roadmapComments.entityType, "item"), eq(roadmapComments.entityId, itemId)));
      await db.delete(roadmapItems).where(eq(roadmapItems.id, itemId));
      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_ITEM_DELETED", detail: `item #${itemId}`, meta: { itemId } });
      return ok({ deleted: true, itemId });
    }
    if (requestId) {
      await db.delete(roadmapComments).where(and(eq(roadmapComments.entityType, "request"), eq(roadmapComments.entityId, requestId)));
      await db.delete(roadmapRequests).where(eq(roadmapRequests.id, requestId));
      await audit({ actorId: user.id, actorRole: user.role, action: "ROADMAP_REQUEST_DELETED", detail: `request #${requestId}`, meta: { requestId } });
      return ok({ deleted: true, requestId });
    }
    return fail("itemId or requestId required", 422);
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "POST", "PATCH", "DELETE"], req?.method);
}
