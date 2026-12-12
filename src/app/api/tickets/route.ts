/**
 * Legacy path — kept so any remaining caller keeps working. Support & Requests
 * now lives at /api/support/tickets (Edge runtime, Turso).
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

export { GET, POST, PATCH, PUT, DELETE } from "../support/tickets/route";
