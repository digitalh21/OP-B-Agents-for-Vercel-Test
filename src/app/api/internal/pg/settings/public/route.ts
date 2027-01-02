export const runtime = "nodejs";
import { ensureTables } from "@/db/bootstrap";
import { handleError, ok, methodNotAllowed } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { getPublicFlags } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** GET /api/settings/public — non-sensitive feature flags for any signed-in user. */
export async function GET() {
  try {
    await ensureTables();
    // The viewer is passed in so the per-user `readOnly` flag (Role/User read-only
    // mode) is accurate on every client poll — not only on the first paint.
    const user = await requireUser();
    return ok({ flags: await getPublicFlags({ id: user.id, role: user.role }) });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function PATCH(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET"], req?.method);
}
