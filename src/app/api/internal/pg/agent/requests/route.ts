export const runtime = "nodejs";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { leadRequests, niches } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { assertWritable } from "@/lib/read-only";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const rows = await db
      .select({
        id: leadRequests.id,
        quantity: leadRequests.quantity,
        status: leadRequests.status,
        kind: leadRequests.kind,
        note: leadRequests.note,
        createdAt: leadRequests.createdAt,
        nicheName: niches.name,
      })
      .from(leadRequests)
      .leftJoin(niches, eq(niches.id, leadRequests.nicheId))
      .where(eq(leadRequests.userId, user.id))
      .orderBy(desc(leadRequests.createdAt))
      .limit(25);
    return ok({ rows });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    // Read-only mode ("Disable Actions") blocks every mutation with a 403.
    const __readOnly = await assertWritable(user);
    if (__readOnly) return __readOnly;
    const body = (await request.json()) as { quantity?: number; nicheId?: number; note?: string };
    const quantity = Math.max(1, Math.min(200, Number(body.quantity ?? 10)));
    const [row] = await db
      .insert(leadRequests)
      .values({
        userId: user.id,
        nicheId: body.nicheId ? Number(body.nicheId) : user.primaryNicheId,
        quantity,
        // Allocation requests always land in Lead Submissions -> Lead Requests.
        kind: "NEW_LEADS",
        note: body.note ?? null,
        status: "PENDING",
      })
      .returning();
    if (!row) return fail("Could not create request", 500);
    await audit({
      actorId: user.id,
      actorRole: user.role,
      action: "LEAD_REQUEST_CREATED",
      detail: `${quantity} leads requested`,
    });
    return ok({ request: row });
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
