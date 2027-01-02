export const runtime = "nodejs";
import { ok } from "@/lib/api";

/**
 * `/api/about/versions` — the App Version & Changelog API used by the `/about`
 * hub (the Admin Control Panel keeps using `/api/admin/versions`, which is the
 * exact same implementation).
 *
 *   GET    → versions + active version + counts (published only for non-staff,
 *            drafts included for ADMIN/HR/MANAGER)
 *   POST   → create a version (draft or published) — ADMIN only
 *   PATCH  → edit a version / toggle Draft ↔ Published — ADMIN only
 *   DELETE → remove a version — ADMIN only
 *   PUT    → alias of POST (no 405 for a mis-configured client)
 *
 * Every mutation writes an audit row straight to Turso (`turso_audit_logs`)
 * inside a non-blocking try/catch in the shared implementation, and every verb
 * answers JSON — never plain text, never a 405.
 */
export const dynamic = "force-dynamic";

/**
 * Shared implementation: the Node worker behind /api/admin/versions. It is imported
 * here (rather than from the public /api/admin/versions path, which is an Edge proxy
 * since the Cloudflare Pages migration) so a Node worker never bounces back through
 * the Edge runtime.
 */
export { GET, POST, PUT, PATCH, DELETE, OPTIONS } from "@/app/api/internal/pg/admin/versions/route";

/** Any other verb still answers JSON (HTTP 200) instead of a 405. */
export function HEAD() {
  return ok({ ok: true, endpoint: "/api/about/versions", allow: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] });
}
