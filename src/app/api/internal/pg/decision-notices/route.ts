export const runtime = "nodejs";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { decisionNotices } from "@/db/schema";
import { handleError, ok, methodNotAllowed, fail} from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { decisionHistory, pendingDecisionNotices } from "@/lib/decisions";
import { ensureTables } from "@/db/bootstrap";

export const dynamic = "force-dynamic";

/** GET: unread notices (block the screen) plus the full history. */
export async function GET() {
  try {
    await ensureTables();
    const user = await requireUser();
    const [pending, history] = await Promise.all([
      pendingDecisionNotices(user.id),
      decisionHistory(user.id, 30),
    ]);

    return ok({
      pending,
      history,
      // a blocking popup is only needed for APPROVED / REJECTED outcomes
      blocking: pending.some((p) => p.status === "APPROVED" || p.status === "REJECTED"),
    });
  } catch (error) {
    return handleError(error);
  }
}

/** PATCH: acknowledge one notice (or all) — records readAt. */
export async function PATCH(request: Request) {
  try {
    const user = await requireUser();
    const body = (await request.json().catch(() => ({}))) as { id?: number; all?: boolean };

    if (body.all) {
      await db
        .update(decisionNotices)
        .set({ readAt: new Date() })
        .where(and(eq(decisionNotices.userId, user.id), sql`${decisionNotices.readAt} is null`));
      return ok({ ok: true, all: true });
    }

    const id = Number(body.id ?? 0);
    // Missing/invalid id is a CLIENT error — 422 JSON, never a 500.
    if (!id) return fail("A numeric `id` (or { all: true }) is required.", 422);
    await db
      .update(decisionNotices)
      .set({ readAt: new Date() })
      .where(and(eq(decisionNotices.id, id), eq(decisionNotices.userId, user.id)));

    return ok({ ok: true });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
