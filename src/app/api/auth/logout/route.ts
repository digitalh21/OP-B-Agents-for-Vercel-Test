/**
 * POST /api/auth/logout — Edge-native.
 *
 * The session cookie is the only server-side state for a sign-out, so clearing it never needs
 * the Node tier: the worker is tried when one exists (it also writes the audit row) and the
 * cookie is cleared locally either way. No /api/internal dependency, no blocking error.
 */
export const runtime = "edge";
export const dynamic = "force-dynamic";

import { nodeTierAvailable, proxyToNode } from "@/lib/edge-bridge";

export async function POST(request: Request) {
  let auditRecorded = false;
  try {
    if (nodeTierAvailable()) {
      const res = await proxyToNode(request, "/api/internal/pg/auth/logout");
      auditRecorded = res.ok;
    }
  } catch {
    /* the cookie is cleared regardless below */
  }
  return Response.json(
    { ok: true, loggedOut: true, auditRecorded },
    {
      status: 200,
      headers: {
        "cache-control": "no-store",
        "set-cookie": "tc_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
      },
    },
  );
}
