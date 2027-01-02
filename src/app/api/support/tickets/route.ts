/**
 * /api/support/tickets — Support & Requests on Turso (Edge runtime).
 *
 * Tickets, their private thread and the top-bar "open tickets" badge counts are
 * read from and written to `turso_support_tickets` / `turso_support_messages`
 * over HTTP. Attachments stay on Backblaze B2 — only the file URL is stored.
 *
 * Postgres-only side effects (B2 attachment ownership check, push notification,
 * resolved/rejected popup) are delegated to the Node bridge; they are
 * best-effort except the attachment check, which is a security gate.
 *
 * With Turso unconfigured the request is forwarded untouched to the Postgres
 * implementation (`/api/internal/pg/tickets`).
 */
import { NextResponse } from "next/server";
import { edgeSessionUser, isStaffRole } from "@/lib/edge-auth";
import { bridgeOp, proxyToNode } from "@/lib/edge-bridge";
import { tursoConfigured } from "@/lib/turso";
import { insertAudit, systemAudit } from "@/lib/turso-audit";
import {
  TICKET_CATEGORIES,
  TICKET_STATUSES,
  addTicketMessage,
  clearTicketMessages,
  createTicket,
  deleteTicket,
  getMessages,
  getTicket,
  getTicketRecord,
  isClosedStatus,
  isTicketStatus,
  listTickets,
  markTicketRead,
  updateTicket,
} from "@/lib/turso-support";

export const runtime = 'edge';
export const dynamic = "force-dynamic";

const PG_FALLBACK = "/api/internal/pg/tickets";

type AttachmentMeta = { id: number; url: string; fileName: string; mimeType: string; sizeBytes: number };

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/** Best-effort audit append — a failed audit must never fail the ticket action. */
async function audit(entry: Parameters<typeof systemAudit>[0]) {
  try {
    await insertAudit(systemAudit(entry));
  } catch (e) {
    console.error("[support/turso] audit append failed", e instanceof Error ? e.message : e);
  }
}

async function attachmentMetaFor(request: Request, urls: Array<string | null>): Promise<Map<string, AttachmentMeta>> {
  const out = new Map<string, AttachmentMeta>();
  const list = urls.filter((u): u is string => Boolean(u));
  if (list.length === 0) return out;
  const res = await bridgeOp<{ entries: Array<[string, AttachmentMeta]> }>(request, "attachmentMeta", { urls: list });
  if (res.ok) for (const [url, meta] of res.data.entries ?? []) out.set(url, meta);
  return out;
}

/** Security gate: only the caller's own Backblaze B2 uploads may be attached. */
async function validatedAttachment(request: Request, url: string | null | undefined): Promise<{ ok: true; url: string | null } | { ok: false; status: number; error: string }> {
  if (!url) return { ok: true, url: null };
  const res = await bridgeOp<{ url: string | null }>(request, "validateAttachment", { url });
  if (!res.ok) return { ok: false, status: res.status, error: res.error };
  return { ok: true, url: res.data.url ?? null };
}

async function notify(request: Request, payload: { title: string; body: string; targetUserId?: string }) {
  const res = await bridgeOp(request, "notify", payload);
  if (!res.ok) console.error("[support/turso] notification failed", res.error);
}

/* ------------------------------------------------------------------ */
/* GET — list (+ badge counts) or one ticket with its thread           */
/* ------------------------------------------------------------------ */


type RouteFn = (...args: any[]) => Promise<Response>;
const safe = (fn: RouteFn): RouteFn => async (...args: any[]) => {
  try {
    return await fn(...args);
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || String(err) }, { status: 500 });
  }
};

async function _GET(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const user = await edgeSessionUser(request);
    if (!user) return jsonError("Not authenticated", 401);
    const staff = isStaffRole(user.role);
    const url = new URL(request.url);
    const id = Number(url.searchParams.get("id") ?? 0);

    if (id) {
      const ticket = await getTicket(String(id), user.id);
      if (!ticket) return jsonError("Ticket not found", 404);
      // Tickets are strictly private: the owner or staff only.
      if (ticket.userId !== user.id && !staff) return jsonError("Not permitted", 403);

      const messages = await getMessages(String(id));
      await markTicketRead(String(id), user.id);
      const meta = await attachmentMetaFor(request, [ticket.proofUrl, ...messages.map((m) => m.attachmentUrl)]);
      return NextResponse.json({
        ticket: { ...ticket, proof: ticket.proofUrl ? (meta.get(ticket.proofUrl) ?? null) : null },
        messages: messages.map((m) => ({ ...m, attachment: m.attachmentUrl ? (meta.get(m.attachmentUrl) ?? null) : null })),
        storage: "turso",
      });
    }

    const { rows, counts } = await listTickets({ viewerId: user.id, isStaff: staff, scope: url.searchParams.get("scope") ?? "ALL" });
    return NextResponse.json({
      rows,
      counts,
      categories: TICKET_CATEGORIES,
      statuses: TICKET_STATUSES,
      viewer: { id: user.id, role: user.role, isStaff: staff },
      storage: "turso",
    });
  } catch (error) {
    console.error("[support/turso] list", error);
    return jsonError(error instanceof Error ? error.message : "Tickets unavailable", 500);
  }
}

/* ------------------------------------------------------------------ */
/* POST — create a ticket                                              */
/* ------------------------------------------------------------------ */

async function _POST(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const user = await edgeSessionUser(request);
    if (!user) return jsonError("Not authenticated", 401);

    // Read-only mode ("Disable Actions") — the Node side owns the rules.
    const ro = await bridgeOp<{ readOnly?: boolean; message?: string }>(request, "readOnly", {});
    if (ro.ok && ro.data?.readOnly) {
      return NextResponse.json(
        { ok: false, error: ro.data.message ?? "Read-only mode is active for your account/role.", readOnly: true },
        { status: 403 },
      );
    }

    const body = (await request.json()) as {
      category?: string;
      subject?: string;
      details?: string;
      proofUrl?: string;
      priority?: string;
      /** management only — raise the ticket on another user's behalf */
      targetUserId?: string;
    };

    const subject = (body.subject ?? "").trim();
    const details = (body.details ?? "").trim();
    if (subject.length < 4) return jsonError("Add a short subject (min 4 characters)", 422);
    if (details.length < 10) return jsonError("Describe the issue in at least 10 characters", 422);

    const proof = await validatedAttachment(request, body.proofUrl);
    if (!proof.ok) return jsonError(proof.error, proof.status);

    const category = body.category ?? "OTHER";

    // ---- Management-initiated ticket: create it in another user's queue -----
    let owner = { id: user.id, name: user.name, role: user.role };
    let targetUserId: string | null = null;
    const requestedTarget = String(body.targetUserId ?? "").trim();
    if (requestedTarget && requestedTarget !== user.id) {
      if (!isStaffRole(user.role)) return jsonError("Only management can raise a ticket on behalf of another user", 403);
      const brief = await bridgeOp<{ user?: { id: string; name: string | null; role: string } }>(request, "userBrief", { id: requestedTarget });
      if (!brief.ok || !brief.data?.user) return jsonError("Target user not found", 404);
      owner = {
        id: brief.data.user.id,
        name: brief.data.user.name ?? "",
        role: brief.data.user.role as typeof user.role,
      };
      targetUserId = owner.id;
    }

    const { ticket, queueNo } = await createTicket({
      userId: owner.id,
      userName: owner.name,
      userRole: owner.role,
      subject,
      category,
      priority: body.priority ?? "NORMAL",
      details,
      attachmentUrl: proof.url,
      targetUserId,
    });

    await notify(request, {
      title: `New ticket ${ticket.ticketNumber}`,
      body: targetUserId
        ? `${user.name} raised a ${category} ticket for ${owner.name}: ${subject}`
        : `${user.name} raised a ${category} ticket: ${subject}`,
    });
    void audit({
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      action: targetUserId ? "TICKET_CREATED_ON_BEHALF" : "TICKET_CREATED",
      detail: `${ticket.ticketNumber}: ${subject}` + (targetUserId ? ` — for ${owner.name}` : ""),
      meta: { ticketId: ticket.id, targetUserId, queueNo, initialQueueNo: ticket.initialQueueNo },
    });

    return NextResponse.json({ ticket, queueNo, storage: "turso" }, { status: 201 });
  } catch (error) {
    console.error("[support/turso] create", error);
    return jsonError(error instanceof Error ? error.message : "Could not create ticket", 500);
  }
}

/* ------------------------------------------------------------------ */
/* PATCH — staff update status / priority / resolution                 */
/* ------------------------------------------------------------------ */

async function _PATCH(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const user = await edgeSessionUser(request);
    // Read-only mode ("Disable Actions") — evaluated by the Node side.
    const ro = await bridgeOp<{ readOnly?: boolean; message?: string }>(request, "readOnly", {});
    if (ro.ok && ro.data?.readOnly) {
      return NextResponse.json(
        { ok: false, error: ro.data.message ?? "Read-only mode is active for your account/role.", readOnly: true },
        { status: 403 },
      );
    }
    if (!user) return jsonError("Not authenticated", 401);
    if (!isStaffRole(user.role)) return jsonError("Staff access required", 403);

    const body = (await request.json()) as { id?: number; status?: string; priority?: string; resolution?: string };
    const id = Number(body.id ?? 0);
    if (!id) return jsonError("id required", 422);
    if (body.status && !isTicketStatus(body.status)) return jsonError("Unknown ticket status", 422);

    const before = await getTicketRecord(String(id));
    if (!before) return jsonError("Ticket not found", 404);

    const updated = await updateTicket(String(id), { status: body.status ?? null, priority: body.priority ?? null });
    if (!updated) return jsonError("Ticket not found", 404);

    const resolution = (body.resolution ?? "").trim();
    if (resolution) {
      await addTicketMessage({
        ticketId: String(id),
        senderId: user.id,
        senderName: user.name,
        senderRole: user.role,
        message: `✅ Resolution: ${resolution}`,
        attachmentUrl: null,
      });
    }

    await notify(request, {
      title: `Ticket ${before.ticketNumber} → ${updated.status}`,
      body: resolution || `Status updated by ${user.name}.`,
      targetUserId: before.userId,
    });
    void audit({ actorId: user.id, actorName: user.name, actorRole: user.role, action: "TICKET_UPDATED", detail: `${before.ticketNumber} → ${updated.status}`, meta: { ticketId: id } });

    if (isClosedStatus(updated.status)) {
      const rejected = updated.status === "REJECTED";
      const notice = await bridgeOp(request, "decisionNotice", {
        userId: before.userId,
        status: rejected ? "REJECTED" : "APPROVED",
        title: rejected ? `Ticket ${before.ticketNumber} rejected ❌` : `Ticket ${before.ticketNumber} resolved ✅`,
        message: rejected
          ? `Your ${before.category.replace(/_/g, " ").toLowerCase()} ticket was rejected.`
          : `Your ${before.category.replace(/_/g, " ").toLowerCase()} ticket has been resolved.`,
        notes: resolution || null,
        entityId: id,
      });
      if (!notice.ok) console.error("[support/turso] decision notice failed", notice.error);
    }

    const ticket = await getTicket(String(id), user.id);
    return NextResponse.json({ ticket, storage: "turso" });
  } catch (error) {
    console.error("[support/turso] update", error);
    return jsonError(error instanceof Error ? error.message : "Update failed", 500);
  }
}

/* ------------------------------------------------------------------ */
/* PUT — reply inside the private thread                               */
/* ------------------------------------------------------------------ */

async function _PUT(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const user = await edgeSessionUser(request);
    if (!user) return jsonError("Not authenticated", 401);
    const staff = isStaffRole(user.role);
    const body = (await request.json()) as { id?: number; message?: string; attachmentUrl?: string };
    const id = Number(body.id ?? 0);
    const message = (body?.message ?? "").trim();
    if (!id) return jsonError("id required", 422);
    if (!message && !body.attachmentUrl) return jsonError("Message is empty", 422);
    if (message.length > 4000) return jsonError("Message is too long (max 4000 characters)", 422);

    const ticket = await getTicketRecord(String(id));
    if (!ticket) return jsonError("Ticket not found", 404);
    // Strictly 1-on-1: the ticket owner or staff.
    if (ticket.userId !== user.id && !staff) return jsonError("Not permitted", 403);

    const attachment = await validatedAttachment(request, body.attachmentUrl);
    if (!attachment.ok) return jsonError(attachment.error, attachment.status);

    const nextStatus = staff ? "WAITING_AGENT" : ticket.status === "RESOLVED" ? "OPEN" : ticket.status;
    const created = await addTicketMessage({
      ticketId: String(id),
      senderId: user.id,
      senderName: user.name,
      senderRole: user.role,
      message: message || "📎 Attachment",
      attachmentUrl: attachment.url,
      nextStatus,
    });
    if (!created) return jsonError("Ticket not found", 404);

    if (ticket.userId !== user.id) {
      await notify(request, { title: `Reply on ${ticket.ticketNumber}`, body: message.slice(0, 140), targetUserId: ticket.userId });
    }

    return NextResponse.json({ message: created, storage: "turso" }, { status: 201 });
  } catch (error) {
    console.error("[support/turso] reply", error);
    return jsonError(error instanceof Error ? error.message : "Could not send", 500);
  }
}

/* ------------------------------------------------------------------ */
/* DELETE — clear chat, or delete a closed ticket                      */
/* ------------------------------------------------------------------ */

async function _DELETE(request: Request) {
  if (!tursoConfigured()) return proxyToNode(request, PG_FALLBACK);
  try {
    const user = await edgeSessionUser(request);
    // Read-only mode ("Disable Actions") — evaluated by the Node side.
    const ro = await bridgeOp<{ readOnly?: boolean; message?: string }>(request, "readOnly", {});
    if (ro.ok && ro.data?.readOnly) {
      return NextResponse.json(
        { ok: false, error: ro.data.message ?? "Read-only mode is active for your account/role.", readOnly: true },
        { status: 403 },
      );
    }
    if (!user) return jsonError("Not authenticated", 401);
    const staff = isStaffRole(user.role);
    const url = new URL(request.url);
    const id = Number(url.searchParams.get("id") ?? 0);
    const scope = url.searchParams.get("scope") === "ticket" ? "ticket" : "messages";
    if (!id) return jsonError("id required", 422);

    const ticket = await getTicketRecord(String(id));
    if (!ticket) return jsonError("Ticket not found", 404);
    if (ticket.userId !== user.id && !staff) return jsonError("Not permitted", 403);

    if (scope === "ticket") {
      if (!isClosedStatus(ticket.status)) return jsonError("Only resolved/closed tickets can be deleted. Resolve the ticket first.", 409);
      await deleteTicket(String(id));
      void audit({ actorId: user.id, actorName: user.name, actorRole: user.role, action: "TICKET_DELETED", detail: ticket.ticketNumber });
      return NextResponse.json({ deleted: true, storage: "turso" });
    }

    await clearTicketMessages({ ticketId: String(id), userId: user.id, userName: user.name, userRole: user.role });
    void audit({ actorId: user.id, actorName: user.name, actorRole: user.role, action: "TICKET_CHAT_CLEARED", detail: ticket.ticketNumber, meta: { ticketId: id } });
    return NextResponse.json({ cleared: true, storage: "turso" });
  } catch (error) {
    console.error("[support/turso] delete", error);
    return jsonError(error instanceof Error ? error.message : "Delete failed", 500);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, PUT, DELETE, OPTIONS" } });
}

export const GET = safe(_GET as RouteFn);
export const POST = safe(_POST as RouteFn);
export const PATCH = safe(_PATCH as RouteFn);
export const PUT = safe(_PUT as RouteFn);
export const DELETE = safe(_DELETE as RouteFn);
