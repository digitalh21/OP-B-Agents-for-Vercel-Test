export const runtime = "nodejs";
/**
 * GET /api/digital-id/[userId] — the full Digital ID Card for ONE user.
 *
 * Signed-in only: a user may read their own card, management (ADMIN / HR /
 * MANAGER) may read anyone's. Agents get a 403 for other people's cards.
 * Returns the card fields (a masked "public" copy is NOT used here — this is
 * the internal, authenticated view).
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { profiles, users } from "@/db/schema";
import { handleError, methodNotAllowed, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { fail } from "@/lib/api";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_request: Request, ctx: { params: Promise<{ userId: string }> }) {
  try {
    const viewer = await requireUser();
    const raw = String((await ctx.params).userId ?? "").trim();
    if (!raw) return fail("User id required", 422);

    const byId = UUID_RE.test(raw) ? eq(users.id, raw) : undefined;
    const [row] = byId
      ? await db
          .select({
            id: users.id,
            name: users.name,
            role: users.role,
            email: users.email,
            phone: users.phone,
            isActive: users.isActive,
            createdAt: users.createdAt,
            dailyLeadLimit: users.dailyLeadLimit,
            customUserId: profiles.customUserId,
            avatarUrl: profiles.avatarUrl,
          })
          .from(users)
          .leftJoin(profiles, eq(profiles.userId, users.id))
          .where(byId)
          .limit(1)
      : await db
          .select({
            id: users.id,
            name: users.name,
            role: users.role,
            email: users.email,
            phone: users.phone,
            isActive: users.isActive,
            createdAt: users.createdAt,
            dailyLeadLimit: users.dailyLeadLimit,
            customUserId: profiles.customUserId,
            avatarUrl: profiles.avatarUrl,
          })
          .from(users)
          .leftJoin(profiles, eq(profiles.userId, users.id))
          .where(eq(profiles.customUserId, raw))
          .limit(1);

    if (!row) return fail("User not found", 404);

    const isSelf = row.id === viewer.id;
    const canManage = viewer.role === "ADMIN" || viewer.role === "HR" || viewer.role === "MANAGER";
    if (!isSelf && !canManage) return fail("You can only view your own Digital ID Card", 403);

    const origin = (() => {
      try {
        return new URL(_request.url).origin;
      } catch {
        return "";
      }
    })();

    return ok({
      ok: true,
      card: {
        id: row.id,
        userId: row.customUserId ?? row.id.slice(0, 8).toUpperCase(),
        name: row.name,
        role: row.role,
        email: row.email,
        phone: row.phone ?? null,
        avatarUrl: row.avatarUrl ?? null,
        perDayLimit: row.dailyLeadLimit ?? 40,
        since: row.createdAt ? new Date(row.createdAt).toISOString() : null,
        status: row.isActive === false ? "INACTIVE" : "ACTIVE",
      },
      verifyUrl: `${origin}/verify-id?q=${encodeURIComponent(row.customUserId ?? row.email ?? row.id)}`,
      canViewProfile: isSelf || canManage,
    });
  } catch (error) {
    return handleError(error);
  }
}

export function POST() {
  return methodNotAllowed(["GET"], "POST");
}
export function PATCH() {
  return methodNotAllowed(["GET"], "PATCH");
}
export function DELETE() {
  return methodNotAllowed(["GET"], "DELETE");
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}
