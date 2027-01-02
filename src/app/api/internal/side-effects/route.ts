import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { assertWritable } from "@/lib/read-only";
import { NextResponse } from "next/server";
/**
 * POST /api/internal/side-effects — Node runtime bridge for the Edge routes.
 *
 * The Turso-backed Edge handlers (Audit Trail, Support & Requests, Profile
 * Activity) own all of their data in Turso, but a few operations still belong
 * to Supabase/Postgres and cannot run on the Edge runtime:
 *
 *   session            resolve the signed-in user (same getSessionUser() as every route)
 *   orgHierarchy       read the reporting tree + profile visibility (staff)
 *   orgHierarchySave   persist reporting lines / roles / visibility (Admin or HR)
 *   agentReporting     the caller's reporting line, filtered by visibility
 *   requestCounts      live queue counts for the sidebar + tab badges
 *   validateAttachment confirm a file is the caller's own Backblaze B2 upload
 *   attachmentMeta     file name / type / size for attachment URLs
 *   notify             push notification row
 *   decisionNotice     ticket resolved / rejected popup for the ticket owner
 *
 * Every op is authenticated with the caller's own session cookie and scoped to
 * what that user is already allowed to do, so the endpoint grants nothing new.
 */
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { fail, handleError, ok } from "@/lib/api";
import { getSessionUser, isStaff, requireUser } from "@/lib/auth";
import { emitDecisionNotice } from "@/lib/decisions";
import { attachmentMeta, validateAttachment } from "@/lib/ticket-attachments";
import { agentReportingLine, orgHierarchyPayload, saveOrgHierarchy } from "@/lib/org-hierarchy-db";
import { requestCountsFor } from "@/lib/request-counts-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = { op?: string; payload?: Record<string, unknown> };

const text = (v: unknown, max: number) => String(v ?? "").slice(0, max);

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Body;
    const op = String(body.op ?? "");
    const payload = (body.payload ?? {}) as Record<string, unknown>;

    if (op === "session") {
      const user = await getSessionUser();
      return ok({ user: user ? { id: user.id, name: user.name, email: user.email, role: user.role } : null });
    }

    const user = await requireUser();

    // Minimal user brief for the Turso-backed ticket route (management "raise on
    // behalf of" flow) — id, name, role only.
    if (op === "userBrief") {
      const id = String(payload.id ?? "").trim();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return fail("Invalid user id", 422);
      const rows = await db.select({ id: users.id, name: users.name, role: users.role }).from(users).where(eq(users.id, id)).limit(1);
      const row = rows[0];
      return row ? ok({ user: row }) : fail("User not found", 404);
    }

    // Read-only ("Disable Actions") state for the SESSION user — the Turso routes
    // run without cookies() access, so they ask the Node side.
    if (op === "readOnly") {
      const blocked = await assertWritable(user);
      return ok({ readOnly: Boolean(blocked), message: blocked ? "Read-only mode is active for your account/role." : null });
    }

    if (op === "validateAttachment") {
      const result = await validateAttachment(typeof payload.url === "string" ? payload.url : null, user.id);
      if (!result.ok) return fail(result?.error, 422);
      return ok({ url: result.url });
    }

    if (op === "attachmentMeta") {
      const urls = Array.isArray(payload.urls) ? payload.urls.map((u) => (typeof u === "string" ? u : null)) : [];
      const meta = await attachmentMeta(urls);
      return ok({ entries: [...meta.entries()] });
    }

    if (op === "orgHierarchy") {
      if (!isStaff(user.role)) return fail("Staff access required", 403);
      return ok(await orgHierarchyPayload(user.role === "ADMIN" || user.role === "HR"));
    }

    if (op === "orgHierarchySave") {
      const result = await saveOrgHierarchy({
        actor: { id: user.id, name: user.name, role: user.role },
        updates: Array.isArray(payload.updates) ? (payload.updates as Array<{ id?: string; position?: string; reportingToId?: string | null }>) : [],
        visibility: payload.visibility as { admin?: boolean; manager?: boolean; teamLead?: boolean } | undefined,
        request,
      });
      if (!result.ok) return fail(result?.error, result.status);
      return ok({ updated: result.updated, ...result.payload });
    }

    if (op === "requestCounts") {
      return ok(await requestCountsFor(user.id, isStaff(user.role)));
    }

    if (op === "agentReporting") {
      return ok(await agentReportingLine(user.id));
    }

    if (op === "notify") {
      const title = text(payload.title, 200).trim();
      if (!title) return fail("Notification title is required", 422);
      const targetUserId = typeof payload.targetUserId === "string" && payload.targetUserId ? payload.targetUserId : null;
      // An agent may only notify the whole staff audience or themselves.
      if (targetUserId && !isStaff(user.role) && targetUserId !== user.id) return fail("Not permitted", 403);
      await db.insert(notifications).values({
        title,
        body: text(payload.body, 500),
        audienceRole: "ALL",
        targetUserId,
        sentBy: user.id,
      });
      return ok({ sent: true });
    }

    if (op === "decisionNotice") {
      if (!isStaff(user.role)) return fail("Staff access required", 403);
      const targetUserId = typeof payload.userId === "string" ? payload.userId : "";
      if (!targetUserId) return fail("userId is required", 422);
      await emitDecisionNotice({
        userId: targetUserId,
        kind: "TICKET",
        status: payload.status === "REJECTED" ? "REJECTED" : "APPROVED",
        title: text(payload.title, 200),
        message: text(payload?.message, 500),
        notes: typeof payload.notes === "string" ? payload.notes : null,
        entityId: typeof payload.entityId === "number" ? payload.entityId : null,
        actorName: user.name,
      });
      return ok({ emitted: true });
    }

    return fail(`Unknown side-effect op "${op}"`, 400);
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
}

export async function GET() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function PATCH() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}

export async function DELETE() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["POST"] }, { status: 200, headers: { Allow: "POST, OPTIONS" } });
}
