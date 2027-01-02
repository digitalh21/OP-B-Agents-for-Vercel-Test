import { eq } from "drizzle-orm";
import { db } from "@/db";
import { databaseConnections } from "@/db/schema";
import { isEngine, type DbProfile } from "@/lib/multi-db";

/**
 * Loads one saved database profile **with its secrets**, server-side only.
 * Results must never be serialised straight to the browser — always pass them
 * through `maskProfile()` from `@/lib/multi-db` first.
 */
export function toProfile(row: typeof databaseConnections.$inferSelect): DbProfile {
  const envKey = row.envKey?.trim() || null;
  const envUrl = envKey ? (process.env[envKey] ?? "").trim() : "";
  const envToken = envKey ? (process.env[`${envKey}_TOKEN`] ?? "").trim() : "";
  return {
    id: row.id,
    nickname: row.nickname,
    engine: isEngine(row.engine) ? row.engine : "supabase_postgres",
    url: envKey ? envUrl : (row.url ?? ""),
    authToken: row.authToken?.trim() || envToken || (row.engine === "turso_libsql" ? (process.env.TURSO_AUTH_TOKEN ?? "") : ""),
    envKey,
    notes: row.notes,
  };
}

export async function loadProfile(id: number): Promise<DbProfile | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = await db.select().from(databaseConnections).where(eq(databaseConnections.id, id)).limit(1);
  return row ? toProfile(row) : null;
}
