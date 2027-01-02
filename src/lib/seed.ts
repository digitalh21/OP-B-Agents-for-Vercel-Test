/**
 * DEMO / MOCK DATA — DISABLED.
 *
 * The application now reads and writes only real records from the live
 * PostgreSQL/Supabase database. No synthetic leads, agents, tickets, approvals,
 * commission entries or broadcasts are ever inserted.
 *
 * `ensureSeed()` is intentionally kept as a no-op so the existing call sites stay
 * valid. It only guarantees the schema exists (idempotent CREATE TABLE IF NOT
 * EXISTS) — it never inserts rows.
 *
 * Empty tables render an empty state in the UI instead of falling back to dummy
 * data.
 *
 * PERFORMANCE / SAFETY CONTRACT (this module is called from ~20 API routes and
 * from the app layout, so it must never become a request bottleneck):
 *   • memoised per process — the DDL runs at most once, later calls return the
 *     already-settled promise immediately;
 *   • hard 8s deadline — a slow or unavailable pooler can never turn a page
 *     load into a 504; the seed simply reports "skipped" and the request
 *     continues (the repair path is `/api/admin/sync-now`);
 *   • fail-open — errors are swallowed, never thrown into a route handler.
 */
import { ensureTables } from "@/db/bootstrap";

/** How long a cold bootstrap may take before we stop waiting for it. */
const SEED_TIMEOUT_MS = 8_000;

type GlobalWithSeed = typeof globalThis & {
  __agsSeedPromise?: Promise<void>;
  __agsSeedOutcome?: "ready" | "timeout" | "error";
};
const g = globalThis as GlobalWithSeed;

/** Races a promise against a deadline and always clears the timer. */
async function withDeadline(promise: Promise<void>, ms: number): Promise<"ready" | "timeout" | "error"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race<"ready" | "timeout" | "error">([
      promise.then(() => "ready" as const),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), ms);
      }),
    ]);
  } catch {
    return "error";
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Schema bootstrap only. Performs no data insertion.
 *
 * Idempotent and cheap after the first call: once the process has completed the
 * bootstrap every subsequent call resolves in a microtask. Concurrent callers
 * share ONE in-flight bootstrap instead of each starting its own DDL run.
 */
export async function ensureSeed(): Promise<void> {
  // Fast path: this process already finished (or was satisfied with) the seed.
  if (g.__agsSeedOutcome === "ready") return;

  // Share one in-flight bootstrap across concurrent requests.
  if (!g.__agsSeedPromise) {
    g.__agsSeedPromise = (async () => {
      const outcome = await withDeadline(ensureTables(), SEED_TIMEOUT_MS);
      g.__agsSeedOutcome = outcome === "ready" ? "ready" : outcome === "timeout" ? "timeout" : "error";
      if (outcome !== "ready") {
        // Fail-open: never block the caller. Allow a later call to retry the
        // bootstrap once (e.g. the pooler was briefly unreachable).
        g.__agsSeedPromise = undefined;
        console.error(`[seed] schema bootstrap ${outcome} — continuing without blocking the request`);
      }
    })();
  }

  // Never reject: the caller gets control back even if the DDL failed/timed out.
  await g.__agsSeedPromise.catch(() => undefined);
}

/**
 * Removed. Bulk synthetic lead generation is no longer available.
 * Retained as a rejected shim so accidental calls fail loudly rather than
 * silently creating dummy rows.
 */
export async function generateLeads(): Promise<never> {
  throw new Error(
    "Mock data generation is disabled. Leads must be created through the real lead pipeline or CSV import.",
  );
}

/** No-op: demo templates are no longer seeded. */
export const NICHE_SEED: readonly never[] = [];
