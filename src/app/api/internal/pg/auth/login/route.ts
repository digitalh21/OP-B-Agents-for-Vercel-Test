export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { fail, handleError, ok, audit, methodNotAllowed } from "@/lib/api";
import { setSessionCookie, verifyPassword, type Role } from "@/lib/auth";
import { hashPassword, isLegacyHash } from "@/lib/password";
import { ensureSeed } from "@/lib/seed";
import { seedDemoUsersIfEmpty } from "@/lib/demo-users";
import { landingRoute } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    await ensureSeed();
    // First-run self-heal: on a completely empty database (e.g. a fresh
    // Supabase project) materialize the demo accounts so the documented
    // demo credentials on the login page work out of the box.
    await seedDemoUsersIfEmpty().catch(() => false);
    const body = (await request.json()) as { email?: string; password?: string };
    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";
    if (!email || !password) return fail("Email and password are required", 422);

    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user || !verifyPassword(password, user.passwordHash)) return fail("Invalid credentials", 401);
    if (!user.isActive) return fail("Account disabled. Contact HR.", 403);

    await setSessionCookie(user.id);

    // Transparent upgrade: pre-hardening rows used one shared constant salt.
    // Re-hash with a fresh per-user salt the moment the password is proven, so
    // legacy hashes age out without ever locking a user out.
    const rehash = isLegacyHash(user.passwordHash) ? hashPassword(password) : null;

    // Presence update, optional rehash and the audit insert are independent —
    // one parallel round-trip.
    await Promise.all([
      db
        .update(users)
        .set({ isOnline: true, lastSeenAt: new Date(), ...(rehash ? { passwordHash: rehash } : {}) })
        .where(eq(users.id, user.id)),
      audit({
        actorId: user.id,
        actorRole: user.role,
        action: "AUTH_LOGIN",
        detail: `${user.name} signed in${rehash ? " (password hash upgraded to per-user salt)" : ""}`,
      }),
    ]);

    return ok({
      user: { id: user.id, name: user.name, role: user.role as Role, email: user.email },
      redirect: landingRoute(user.role),
    });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function GET(req: Request) {
  return methodNotAllowed(["POST"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["POST"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["POST"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["POST"], req?.method);
}
