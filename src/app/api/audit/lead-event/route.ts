/**
 * Direct-to-Turso audit beacon — Edge Runtime.
 *
 * The agent's browser fires this after a status / call-notes save succeeds.
 * It runs on the Edge runtime (`export const runtime = "edge"`) and writes ONE
 * row straight into `turso_audit_logs` through the fetch-based libSQL client
 * (`@libsql/client/web`) — no Node APIs, no Postgres round trip, and it never
 * blocks the workspace UI (`keepalive` fetch, result ignored by the caller).
 *
 * The report route (`/api/agent/leads/[id]`) also writes the same event
 * server-side, so the trail is complete even if the browser closes early.
 * Every response is JSON — never plain text, never a 405.
 */
import { verifySessionCookie } from "@/lib/edge-auth";
import { insertAudit, systemAudit } from "@/lib/turso-audit";
import { tursoConfigured } from "@/lib/turso";
import { isCallOutcome } from "@/lib/my-leads";

export const runtime = "edge";
export const dynamic = "force-dynamic";

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const ALLOWED_ACTIONS = new Set([
  "CALL_REPORT_SUBMITTED",
  "LEAD_OPENED",
  "CALL_STARTED",
  "WHATSAPP_SENT",
  "MY_LEADS_STATUS_UPDATED",
]);

function clamp(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const s = typeof value === "string" ? value : JSON.stringify(value);
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export async function POST(request: Request) {
  try {
    // HMAC-verified session cookie only (Web Crypto — edge-safe, no DB lookup).
    const userId = await verifySessionCookie(request);
    if (!userId) return json({ ok: false, error: "Not signed in" }, 401);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action ?? "").trim();
    if (!ALLOWED_ACTIONS.has(action)) return json({ ok: false, error: "Unsupported audit action" }, 422);

    const leadIdRaw = Number(body.leadId ?? 0);
    const leadId = Number.isInteger(leadIdRaw) && leadIdRaw > 0 ? leadIdRaw : null;

    if (!tursoConfigured()) {
      // Not an error for the caller: the workspace already saved its report.
      return json({ ok: true, skipped: "turso-not-configured" });
    }

    const meta = (body.meta && typeof body.meta === "object" ? body.meta : {}) as Record<string, unknown>;
    const outcome = meta.callOutcome;
    await insertAudit(
      systemAudit({
        actorId: userId,
        actorRole: typeof meta.actorRole === "string" ? meta.actorRole : null,
        action,
        detail: clamp(body.detail, 800),
        leadId,
        meta: {
          ...meta,
          ...(isCallOutcome(outcome) ? { callOutcome: outcome } : {}),
          source: typeof meta.source === "string" ? meta.source : "agent_workspace",
          via: "edge-audit-beacon",
        },
      }),
    );

    return json({ ok: true, wrote: "turso_audit_logs" });
  } catch (error) {
    // Fail-open: an audit failure must never look like a failed save.
    return json({ ok: false, error: error instanceof Error ? error.message : "Audit write failed" }, 200);
  }
}

/** GET — documents the endpoint instead of answering 405. */
export async function GET() {
  return json({
    ok: false,
    error: "Use POST with { leadId, action, detail, meta } to append a turso_audit_logs row.",
    actions: ["CALL_REPORT_SUBMITTED", "LEAD_OPENED", "CALL_STARTED", "WHATSAPP_SENT", "MY_LEADS_STATUS_UPDATED"],
  });
}

/** PUT / PATCH behave like POST; DELETE is a no-op with a JSON explanation. */
export const PUT = POST;
export const PATCH = POST;

export async function DELETE() {
  return json({ ok: false, error: "Audit rows in turso_audit_logs are append-only and are never deleted by this endpoint." });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" } });
}
