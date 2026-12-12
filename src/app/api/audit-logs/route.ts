/**
 * Legacy path — kept so existing callers keep working.
 * The Audit Trail now lives at /api/admin/audit-logs (Edge runtime, Turso).
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

export { GET, DELETE } from "../admin/audit-logs/route";
