import { getBoolSetting, SETTING_KEYS } from "@/lib/settings";

/**
 * Turso offload master switch (`system_settings.turso_offload_enabled`).
 *
 * When ON (default) audit logs / helpdesk rows are written straight to Turso
 * (`turso_audit_logs`). When OFF the offload is **paused cleanly**: every
 * writer returns without touching Turso and without throwing, so the Supabase
 * save that triggered it is completely unaffected.
 *
 * The flag is cached for 5 seconds (same TTL as the settings cache) so a busy
 * audit path does not re-read `system_settings` on every single event.
 *
 * Node-only (imports the pg-backed settings module) — every caller is a Node
 * route helper, never an Edge route.
 */
let cache: { on: boolean; at: number } | null = null;
const TTL_MS = 5_000;

export async function tursoOffloadEnabled(): Promise<boolean> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.on;
  let on = true;
  try {
    on = await getBoolSetting(SETTING_KEYS.tursoOffloadEnabled);
  } catch {
    // settings unreadable (fresh DB / cold pool) — fail open so audits keep flowing
    on = true;
  }
  cache = { on, at: Date.now() };
  return on;
}

/** Test hook / used after the Admin flips the switch. */
export function invalidateTursoGate() {
  cache = null;
}
