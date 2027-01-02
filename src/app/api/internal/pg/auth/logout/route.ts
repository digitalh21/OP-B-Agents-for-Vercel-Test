export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { clearSessionCookie, getSessionUser } from "@/lib/auth";
import { handleError, ok, methodNotAllowed } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const user = await getSessionUser();
    if (user) {
      await db.update(users).set({ isOnline: false }).where(eq(users.id, user.id));
    }
    await clearSessionCookie();
    return ok({ ok: true });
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
