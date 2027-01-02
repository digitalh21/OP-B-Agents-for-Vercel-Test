export const runtime = "nodejs";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { profiles, users } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { handleError, methodNotAllowed, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { slugifyProfile } from "@/lib/profile-slug";

export const dynamic = "force-dynamic";

/**
 * GET /api/profiles/slug?userId=<uuid>   → the user's unique shareable slug
 * GET /api/profiles/slug?slug=<slug>     → { userId } for that slug
 *
 * Every user has a deterministic slug (`<name>-<uuid6>`) stored in
 * `profiles.profile_slug`; it is generated on demand the first time it is
 * needed, so a slug URL can never 404 for a user who has never opened a profile.
 */
export async function GET(request: Request) {
  try {
    await requireUser();
    await ensureTables();
    const url = new URL(request.url);
    const userId = (url.searchParams.get("userId") ?? "").trim();
    const slug = (url.searchParams.get("slug") ?? "").trim();

    if (slug) {
      const [row] = await db
        .select({ userId: profiles.userId })
        .from(profiles)
        .where(sql`lower(${profiles.profileSlug}) = ${slug.toLowerCase()}`)
        .limit(1);
      if (!row) return ok({ ok: false, error: "No profile matches that slug" });
      return ok({ ok: true, slug: slug.toLowerCase(), userId: row.userId });
    }

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      return ok({ ok: false, error: "userId or slug is required" });
    }

    const [existing] = await db.select({ slug: profiles.profileSlug }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
    if (existing?.slug) return ok({ ok: true, userId, slug: existing.slug });

    // Generate + persist deterministically (name + first 6 of the uuid).
    const [u] = await db.select({ name: users.name }).from(users).where(eq(users.id, userId)).limit(1);
    const next = slugifyProfile(u?.name ?? "user", userId);
    try {
      await db
        .insert(profiles)
        .values({ userId, profileSlug: next })
        .onConflictDoUpdate({ target: profiles.userId, set: { profileSlug: next } });
    } catch {
      /* a racing request may have written it — re-read below */
    }
    const [after] = await db.select({ slug: profiles.profileSlug }).from(profiles).where(eq(profiles.userId, userId)).limit(1);
    return ok({ ok: true, userId, slug: after?.slug ?? next });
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
