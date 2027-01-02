export const runtime = "nodejs";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { sapAcknowledgements, sapPolicies } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { isStaff, requireUser } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";

export const dynamic = "force-dynamic";

function clean(v: unknown, max: number) {
  return String(v ?? "").trim().slice(0, max);
}

export async function GET() {
  try {
    await ensureTables().catch(() => undefined);
    const user = await requireUser();
    const staff = isStaff(user.role);

    const [policies, acks, counts] = await Promise.all([
      db.select().from(sapPolicies).orderBy(sapPolicies.sortOrder, desc(sapPolicies.updatedAt), desc(sapPolicies.id)).limit(500),
      staff
        ? db.select().from(sapAcknowledgements).orderBy(desc(sapAcknowledgements.acknowledgedAt)).limit(500)
        : db.select().from(sapAcknowledgements).where(eq(sapAcknowledgements.userId, user.id)).orderBy(desc(sapAcknowledgements.acknowledgedAt)).limit(200),
      db.select({ policyId: sapAcknowledgements.policyId, count: sql<number>`count(*)::int` }).from(sapAcknowledgements).groupBy(sapAcknowledgements.policyId),
    ]);

    const countMap = new Map(counts.map((c) => [c.policyId, Number(c.count ?? 0)]));
    const myAckSet = new Set(acks.filter((a) => a.userId === user.id).map((a) => a.policyId));

    const visiblePolicies = policies.filter((p) => {
      const status = (p as any).status ?? (p.isPublished ? "published" : "draft");
      const published = status === "published" && p.isPublished !== false;
      if (staff) return true;
      if (!published) return false;
      return p.roleScope === "ALL" || p.roleScope === user.role;
    });

    const mandatory = visiblePolicies.filter((p) => p.isMandatory);
    const acknowledgedMandatory = mandatory.filter((p) => myAckSet.has(p.id)).length;

    return ok({
      policies: visiblePolicies.map((p) => ({ ...p, ackCount: countMap.get(p.id) ?? 0, acknowledgedByMe: myAckSet.has(p.id) })),
      acknowledgements: acks,
      stats: {
        totalPolicies: visiblePolicies.length,
        mandatory: mandatory.length,
        acknowledgedMandatory,
        compliancePct: mandatory.length === 0 ? 100 : Math.round((acknowledgedMandatory / mandatory.length) * 100),
      },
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

    if (action === "create_policy") {
      if (!isStaff(user.role)) return fail("Staff access required", 403);
      const title = clean(body.title, 160);
      if (title.length < 3) return fail("Title must be at least 3 characters", 422);
      const sections = Array.isArray(body.sections) ? (body.sections as any[]).slice(0, 30).map((x) => ({ heading: clean(x?.heading, 160), body: clean(x?.body, 8000) })).filter((x) => x.heading || x.body) : [];
      const [row] = await db
        .insert(sapPolicies)
        .values({
          title,
          category: clean(body.category, 60) || "General",
          content: clean(body.content, 20000),
          contentBody: clean(body.contentBody ?? body.content, 20000),
          sections,
          documentUrl: clean(body.documentUrl, 2000) || null,
          roleScope: ["ALL", "ADMIN", "MANAGER", "HR", "AGENT"].includes(String(body.roleScope)) ? String(body.roleScope) : "ALL",
          isMandatory: Boolean(body.isMandatory),
          isPublished: body.status ? String(body.status) === "published" : body.isPublished !== false,
          status: String(body.status ?? (body.isPublished === false ? "draft" : "published")) === "draft" ? "draft" : "published",
          sortOrder: Number(body.sortOrder ?? 0) || 0,
          createdBy: user.id,
          createdByName: user.name,
          updatedAt: new Date(),
        })
        .returning();
      await audit({ actorId: user.id, actorRole: user.role, action: "SAP_POLICY_CREATED", detail: title, meta: { policyId: row!.id } });
      return ok({ policy: row }, 201);
    }

    if (action === "acknowledge") {
      const policyId = Number(body.policyId ?? 0);
      if (!policyId) return fail("policyId required", 422);
      const [policy] = await db.select().from(sapPolicies).where(eq(sapPolicies.id, policyId)).limit(1);
      if (!policy) return fail("Policy not found", 404);
      const [row] = await db
        .insert(sapAcknowledgements)
        .values({ policyId, userId: user.id, userName: user.name, userRole: user.role })
        .onConflictDoNothing()
        .returning();
      await audit({ actorId: user.id, actorRole: user.role, action: "SAP_POLICY_ACKNOWLEDGED", detail: policy.title, meta: { policyId } });
      return ok({ acknowledgement: row ?? null, alreadyAcknowledged: !row });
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
    const id = Number(body.id ?? 0);
    if (!id) return fail("id required", 422);

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (typeof body.title === "string") patch.title = clean(body.title, 160);
    if (typeof body.category === "string") patch.category = clean(body.category, 60) || "General";
    if (typeof body.content === "string") patch.content = clean(body.content, 20000);
    if (typeof body.contentBody === "string") patch.contentBody = clean(body.contentBody, 20000);
    if (Array.isArray(body.sections)) patch.sections = (body.sections as any[]).slice(0, 30).map((x) => ({ heading: clean(x?.heading, 160), body: clean(x?.body, 8000) })).filter((x) => x.heading || x.body);
    if (typeof body.documentUrl === "string") patch.documentUrl = clean(body.documentUrl, 2000) || null;
    if (typeof body.roleScope === "string" && ["ALL", "ADMIN", "MANAGER", "HR", "AGENT"].includes(body.roleScope)) patch.roleScope = body.roleScope;
    if (typeof body.isMandatory === "boolean") patch.isMandatory = body.isMandatory;
    if (typeof body.isPublished === "boolean") patch.isPublished = body.isPublished;
    if (typeof body.status === "string") {
      const st = body.status === "draft" ? "draft" : "published";
      patch.status = st;
      patch.isPublished = st === "published";
    }
    if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder ?? 0) || 0;

    const [row] = await db.update(sapPolicies).set(patch).where(eq(sapPolicies.id, id)).returning();
    if (!row) return fail("Policy not found", 404);
    await audit({ actorId: user.id, actorRole: user.role, action: "SAP_POLICY_UPDATED", detail: row.title, meta: { policyId: id, patch: Object.keys(patch) } });
    return ok({ policy: row });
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
    const id = Number(url.searchParams.get("id") ?? 0);
    if (!id) return fail("id required", 422);
    await db.delete(sapAcknowledgements).where(eq(sapAcknowledgements.policyId, id));
    await db.delete(sapPolicies).where(eq(sapPolicies.id, id));
    await audit({ actorId: user.id, actorRole: user.role, action: "SAP_POLICY_DELETED", detail: `policy #${id}`, meta: { policyId: id } });
    return ok({ deleted: true, id });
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
