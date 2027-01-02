export const runtime = "nodejs";
/**
 * `/api/public/verify-id` — canonical PUBLIC alias of `/api/verify-id`.
 *
 * Strictly public (no auth), matching methods (GET / POST / OPTIONS), always
 * JSON and never a raw personal field: the masking happens server-side in the
 * shared implementation.
 */
export const dynamic = "force-dynamic";

/** Node worker implementation — never the Edge proxy at /api/verify-id. */
export { GET } from "@/app/api/internal/pg/verify-id/route";
export const OPTIONS = async () =>
  new Response(JSON.stringify({ ok: true, allow: ["GET", "POST"] }), {
    status: 200,
    headers: { "content-type": "application/json", "Cache-Control": "no-store" },
  });

/** POST `{ q }` (or `?q=`) — same lookup for clients that cannot send a query string. */
export async function POST(request: Request) {
  const { GET } = await import("@/app/api/internal/pg/verify-id/route");
  const body = (await request.json().catch(() => ({}))) as { q?: string; email?: string; userId?: string };
  const q = String(body.q ?? body.email ?? body.userId ?? "").trim();
  const url = new URL(request.url);
  if (q) url.searchParams.set("q", q);
  return GET(new Request(url.toString()));
}

function nope(method: string) {
  return new Response(
    JSON.stringify({ ok: false, error: `Use GET or POST to verify a Digital ID Card (received ${method}).`, allow: ["GET", "POST"] }),
    { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } },
  );
}
export function PUT() {
  return nope("PUT");
}
export function PATCH() {
  return nope("PATCH");
}
export function DELETE() {
  return nope("DELETE");
}
