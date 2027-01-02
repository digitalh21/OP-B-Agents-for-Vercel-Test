export const runtime = "nodejs";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { notificationReceipts, notifications, userNotificationPreferences, users } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { asUserId, requireStaff, requireUser } from "@/lib/auth";
import { featureKeyForNotification, parseNotificationMatrix, resolveDelivery } from "@/lib/notification-matrix";
import { SETTING_KEYS, getSetting } from "@/lib/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const rows = await db
      .select({
        id: notifications.id,
        title: notifications.title,
        body: notifications.body,
        type: notifications.type,
        audienceRole: notifications.audienceRole,
        targetUserId: notifications.targetUserId,
        sentBy: notifications.sentBy,
        readAt: notifications.readAt,
        seenAt: notifications.seenAt,
        metadata: notifications.metadata,
        createdAt: notifications.createdAt,
        receiptSeenAt: notificationReceipts.seenAt,
      })
      .from(notifications)
      .leftJoin(
        notificationReceipts,
        and(eq(notificationReceipts.notificationId, notifications.id), eq(notificationReceipts.userId, user.id)),
      )
      .where(
        or(
          eq(notifications.targetUserId, user.id),
          and(inArray(notifications.audienceRole, ["ALL", user.role]), isNull(notifications.targetUserId)),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(200);

    // Delivery gate: Global master ON AND role enabled AND user preference ON
    // (critical channels ignore the user preference). Rows that fail the gate
    // are simply not delivered — the stored record is untouched.
    let matrix = parseNotificationMatrix("");
    let userPrefs: Record<string, boolean> = {};
    try {
      const [rawMatrix, prefRow] = await Promise.all([
        getSetting(SETTING_KEYS.notificationRoleMatrix),
        db
          .select({ prefs: userNotificationPreferences.prefs })
          .from(userNotificationPreferences)
          .where(eq(userNotificationPreferences.userId, user.id))
          .limit(1),
      ]);
      matrix = parseNotificationMatrix(rawMatrix);
      userPrefs = (prefRow[0]?.prefs ?? {}) as Record<string, boolean>;
    } catch {
      /* settings/prefs unreadable — fall back to permissive defaults */
    }
    const bellOn = resolveDelivery({ matrix, key: "header_bell", role: user.role, userPrefs });

    const deliverable = rows.filter((r) => {
      const key = featureKeyForNotification(r.type, r.title);
      if (!key) return true; // untagged system notice — not part of the matrix
      return resolveDelivery({ matrix, key, role: user.role, userPrefs });
    });

    const mapped = deliverable.map((r) => {
      const seenAt = r.receiptSeenAt ?? r.seenAt ?? r.readAt ?? null;
      return {
        id: r.id,
        title: r.title,
        body: r.body,
        type: r.type ?? "SYSTEM",
        audienceRole: r.audienceRole,
        targetUserId: r.targetUserId,
        sentBy: r.sentBy,
        readAt: seenAt,
        seenAt,
        isRead: Boolean(seenAt),
        metadata: r.metadata ?? {},
        createdAt: r.createdAt,
      };
    });

    return ok({
      rows: mapped,
      unread: mapped.filter((r) => !r.isRead).length,
      // the bell / badge render only when the Admin allows those channels
      bellEnabled: bellOn,
      suppressed: rows.length - deliverable.length,
    });
  } catch (error) {
    return handleError(error);
  }
}

/** Broadcast push notification to agents / roles */
export async function POST(request: Request) {
  try {
    const staff = await requireStaff();
    const body = (await request.json()) as {
      title?: string;
      message?: string;
      audienceRole?: string;
      targetUserId?: string;
      type?: string;
      metadata?: Record<string, unknown>;
    };
    const title = (body.title ?? "").trim();
    const message = (body?.message ?? "").trim();
    if (!title || !message) return fail("Title and message are required", 422);
    const audienceRole = (body.audienceRole ?? "ALL").toUpperCase();

    const targetUserId = asUserId(body.targetUserId);
    const [row] = await db
      .insert(notifications)
      .values({
        title,
        body: message,
        type: (body.type ?? "SYSTEM").toUpperCase().slice(0, 40),
        audienceRole,
        targetUserId,
        sentBy: staff.id,
        metadata: body.metadata ?? {},
      })
      .returning();

    if (targetUserId) {
      await db.update(users).set({ lastSeenAt: new Date() }).where(eq(users.id, targetUserId));
    }

    const [{ value }] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(notifications)
      .where(eq(notifications.id, row!.id));

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "PUSH_BROADCAST",
      detail: `${title} → ${audienceRole}`,
    });

    return ok({ notification: row, delivered: Number(value ?? 1) });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * PATCH { id } -> mark a single notification as Seen for the current user.
 * (Mark-all is intentionally not supported in the UI.)
 */
export async function PATCH(request: Request) {
  try {
    const user = await requireUser();
    const body = (await request.json().catch(() => ({}))) as { id?: number; markAll?: boolean };
    const id = Number(body.id ?? 0);

    if (id > 0) {
      const now = new Date();
      // For targeted notifications, update the row directly.
      await db
        .update(notifications)
        .set({ readAt: now, seenAt: now, isRead: true })
        .where(and(eq(notifications.id, id), eq(notifications.targetUserId, user.id), isNull(notifications.readAt)));

      // For audience/role notifications (or any notification), record a per-user receipt.
      await db
        .insert(notificationReceipts)
        .values({ notificationId: id, userId: user.id, seenAt: now })
        .onConflictDoNothing();

      return ok({ ok: true, id, seenAt: now.toISOString() });
    }

    // Backward-compat: if an old client calls PATCH without id, mark only that user's targeted notifications.
    // (The "Mark all" button is removed from the UI per product requirement.)
    if (body.markAll === true) {
      const now = new Date();
      await db
        .update(notifications)
        .set({ readAt: now, seenAt: now, isRead: true })
        .where(and(eq(notifications.targetUserId, user.id), isNull(notifications.readAt)));
      return ok({ ok: true, marked: "targeted" });
    }

    return fail("id is required", 422);
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "POST", "PATCH"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "POST", "PATCH"], req?.method);
}
