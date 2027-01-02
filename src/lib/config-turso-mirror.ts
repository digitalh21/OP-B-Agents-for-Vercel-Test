import { tursoRun } from "@/lib/turso";

/**
 * config-turso-mirror.ts — Turso mirror of the Admin settings that the Edge handlers need.
 *
 * Separated from src/lib/mirror.ts on purpose: mirror.ts imports the pg pool, so it can only
 * be used by Node route handlers. This module touches libSQL over HTTP only, which means an
 * Edge route (/api/settings/system) can mirror a saved config into Turso without pulling
 * Postgres drivers into its Pages bundle.
 *
 * Canonical values stay in Supabase system_settings; Turso keeps a read replica so the
 * SQLite-first Edge code (audit/support) can resolve the cache policy and the Admin panel
 * widget order without a Postgres round trip. Fire-and-forget: never throws, never blocks.
 */

export const TURSO_CONFIG_TABLE = "turso_app_config";

/** Keys mirrored — the two new Admin features plus the UI surfaces they drive. */
export const MIRRORED_CONFIG_KEYS = new Set([
  "cache_load_scheduler",
  "admin_widget_tree",
  "toast_style_config",
  "top_ribbon_config",
  "progress_bar_config",
  "digital_id_config",
]);

let schemaReady = false;

export async function mirrorConfigToTurso(
  key: string,
  value: string,
  updatedBy?: string | null,
): Promise<{ ok: boolean; table: string; error?: string }> {
  try {
    if (!schemaReady) {
      await tursoRun(
        "CREATE TABLE IF NOT EXISTS " +
          TURSO_CONFIG_TABLE +
          " (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT, updated_by TEXT)",
      );
      schemaReady = true;
    }
    await tursoRun({
      sql:
        "insert into " + TURSO_CONFIG_TABLE + " (key, value, updated_at, updated_by) values (?, ?, ?, ?) " +
        "on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
      args: [key, value, new Date().toISOString(), updatedBy ?? null],
    });
    return { ok: true, table: TURSO_CONFIG_TABLE };
  } catch (e) {
    return { ok: false, table: TURSO_CONFIG_TABLE, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Never throws, never awaits on the request path. */
export function fireConfigMirror(key: string, value: string, updatedBy?: string | null): void {
  if (!MIRRORED_CONFIG_KEYS.has(key)) return;
  void mirrorConfigToTurso(key, value, updatedBy)
    .then((r) => {
      if (!r.ok) console.error("[mirror] config Turso write failed (" + key + "): " + r.error);
    })
    .catch((e: unknown) => console.error("[mirror] config mirror threw:", e instanceof Error ? e.message : String(e)));
}
