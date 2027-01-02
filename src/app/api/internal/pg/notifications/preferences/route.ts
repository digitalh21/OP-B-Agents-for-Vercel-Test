export const runtime = "nodejs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { userNotificationPreferences } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, ok } from "@/lib/api";
import { assertWritable } from "@/lib/read-only";
import { requireUser } from "@/lib/auth";
import {
  NOTIFICATION_FEATURES,
  enabledFeaturesForRole,
  isUserToggleable,
  parseNotificationMatrix,
} from "@/lib/notification-matrix";
import { SETTING_KEYS, getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

/**
 * /api/notifications/preferences — the individual user's notification settings.
 *
 *  GET   → the matrix features the Admin has enabled for THIS user's role (the
 *          ceiling), the user's saved preferences and the effective decision
 *          for every feature.
 *  PATCH → save the user's personal ON/OFF choices. Preferences outside the
 *          Admin ceiling are rejected (they can never widen what Admin allows).
 */

function orgLevelOf(_userId: string): string | null {
  // Team Lead is expressed through `profiles.org_level`; the matrix column is
  // resolved from the session role + org level on the server where available.
  return null;
}

export async function GET() {
  try {
    const user = await requireUser();
    await ensureTables();

    const matrix = parseNotificationMatrix(await getSetting(SETTING_KEYS.notificationRoleMatrix).catch(() => ""));
    const [row] = await db
      .select({ prefs: userNotificationPreferences.prefs })
      .from(userNotificationPreferences)
      .where(eq(userNotificationPreferences.userId, user.id))
      .limit(1);
    const saved = (row?.prefs ?? {}) as Record<string, boolean>;

    const allowed = enabledFeaturesForRole(matrix, user.role, orgLevelOf(user.id));
    const items = NOTIFICATION_FEATURES.filter((f) => allowed.some((a) => a.key === f.key)).map((f) => {
      const toggleable = isUserToggleable(f.key);
      const pref = saved[f.key];
      return {
        key: f.key,
        label: f.label,
        description: f.description,
        kind: f.kind,
        critical: Boolean(f.critical),
        /** false for critical system channels — the switch renders locked ON */
        toggleable,
        /** effective ON/OFF for this user */
        enabled: toggleable ? pref !== false : true,
        /** what the user explicitly chose (undefined = never touched) */
        preference: typeof pref === "boolean" ? pref : null,
      };
    });

    // Features the Admin has switched off for this role — shown read-only so the
    // user understands why an alert is not configurable.
    const blocked = NOTIFICATION_FEATURES.filter((f) => !allowed.some((a) => a.key === f.key)).map((f) => ({
      key: f.key,
      label: f.label,
      kind: f.kind,
    }));

    return ok({
      items,
      blocked,
      role: user.role,
      name: user.name ?? null,
      updatedAt: row ? new Date().toISOString() : null,
      matrixUpdated: null,
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser();
    // Read-only mode ("Disable Actions") blocks every mutation with a 403.
    const __readOnly = await assertWritable(user);
    if (__readOnly) return __readOnly;
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const incoming = (body.prefs ?? body) as Record<string, unknown>;
    if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return fail("Invalid preferences payload", 422);

    const matrix = parseNotificationMatrix(await getSetting(SETTING_KEYS.notificationRoleMatrix).catch(() => ""));
    const allowedKeys = new Set(
      enabledFeaturesForRole(matrix, user.role, orgLevelOf(user.id))
        .filter((f) => isUserToggleable(f.key))
        .map((f) => f.key),
    );

    const clean: Record<string, boolean> = {};
    for (const [key, value] of Object.entries(incoming)) {
      if (!NOTIFICATION_FEATURES.some((f) => f.key === key)) continue;
      if (!allowedKeys.has(key)) continue; // the Admin ceiling always wins
      if (typeof value === "boolean") clean[key] = value;
    }

    const now = new Date();
    await db
      .insert(userNotificationPreferences)
      .values({ userId: user.id, prefs: clean, updatedAt: now })
      .onConflictDoUpdate({
        target: userNotificationPreferences.userId,
        set: { prefs: clean, updatedAt: now },
      });

    return ok({ ok: true, prefs: clean, saved: Object.keys(clean).length });
  } catch (error) {
    return handleError(error);
  }
}

export const PUT = PATCH;
export const POST = PATCH;

/** DELETE resets THIS user's preferences back to the defaults (nothing else). */
export async function DELETE() {
  try {
    const user = await requireUser();
    await ensureTables();
    const now = new Date();
    await db
      .insert(userNotificationPreferences)
      .values({ userId: user.id, prefs: {}, updatedAt: now })
      .onConflictDoUpdate({ target: userNotificationPreferences.userId, set: { prefs: {}, updatedAt: now } });
    return ok({ ok: true, prefs: {}, reset: true });
  } catch (error) {
    return handleError(error);
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" } });
}
