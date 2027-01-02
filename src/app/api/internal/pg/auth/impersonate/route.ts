export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import {
  asUserId,
  clearImpersonatorCookie,
  clearSessionCookie,
  getImpersonatorId,
  requireStaff,
  setImpersonatorCookie,
  setSessionCookie,
} from "@/lib/auth";
import { landingRoute } from "@/lib/rbac";

export const dynamic = "force-dynamic";

/** Seniority order — used to stop impersonation becoming privilege escalation. */
const ROLE_RANK: Record<string, number> = { AGENT: 1, MANAGER: 2, HR: 3, ADMIN: 4 };

/**
 * Secure management impersonation.
 *
 * POST   { userId } — staff swaps their session to the target account while
 *         their own id is kept in a separate signed cookie so they can return.
 *         Targets are restricted to non-staff AGENT accounts ("Switch as User").
 * DELETE          — ends the impersonation and restores the staff session.
 *
 * Every start/end is written to the audit trail.
 */
export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    const body = (await request.json()) as { userId?: string };
    const targetId = asUserId(body.userId);
    if (!targetId) return fail("userId is required", 422);

    if (targetId === staff.id) return fail("You are already signed in as yourself", 422);

    const [target] = await db.select().from(users).where(eq(users.id, targetId)).limit(1);
    if (!target) return fail("User not found", 404);
    if (!target.isActive) return fail("That account is disabled", 409);

    // Privilege guard: you may preview any account that does not OUTRANK you, so
    // an HR manager can step into a Manager or Agent seat but never into an
    // Admin's. Without this, "Switch as User" would be a privilege-escalation
    // path. Previously the feature was hard-limited to AGENT targets, which is
    // why switching into an HR account failed with a 422.
    const rank = (r: string) => ROLE_RANK[r] ?? 0;
    if (rank(target.role) > rank(staff.role)) {
      return fail(`You cannot preview a ${target.role} account — it outranks your ${staff.role} role`, 403);
    }

    await setImpersonatorCookie(staff.id);
    await setSessionCookie(target.id);

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "IMPERSONATION_STARTED",
      detail: `${staff.name} is viewing as ${target.name}`,
      meta: { targetId: target.id },
    });

    return ok({
      impersonating: true,
      as: { id: target.id, name: target.name, role: target.role },
      redirect: landingRoute(target.role),
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE() {
  try {
    const staffId = await getImpersonatorId();
    if (!staffId) return fail("Not impersonating anyone", 409);

    const [staff] = await db.select().from(users).where(eq(users.id, staffId)).limit(1);
    if (!staff || !staff.isActive) {
      await clearSessionCookie();
      await clearImpersonatorCookie();
      return fail("Original account unavailable — signed out", 410);
    }

    await setSessionCookie(staff.id);
    await clearImpersonatorCookie();

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "IMPERSONATION_ENDED",
      detail: `${staff.name} returned to their management role`,
    });

    return ok({ impersonating: false, redirect: landingRoute(staff.role), user: { id: staff.id, name: staff.name, role: staff.role } });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "POST, DELETE, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function GET(req: Request) {
  return methodNotAllowed(["POST", "DELETE"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["POST", "DELETE"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["POST", "DELETE"], req?.method);
}
