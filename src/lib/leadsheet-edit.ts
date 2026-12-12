/**
 * Inline Lead-Sheet editing gates — shared by the API routes and used by the
 * client to render pills instead of dropdowns when editing is disabled.
 *
 * Controlled from the Admin Control Panel ("Lead Sheet Editing Controls"):
 * three master switches + a role CSV (leadsheet_edit_roles). Server-side the
 * API enforces both; the UI simply mirrors what the server would allow.
 */
import { getPublicFlags } from "@/lib/settings";
import { normalizeRole } from "@/lib/menu-visibility";

export type LeadsheetEditAction = "callStatus" | "pipelineStatus" | "assign";

import { CALL_STATUS_PRESETS, PIPELINE_STATUS_PRESETS } from "@/lib/lead-sheet";
/** Spec-exact validators for the two distinct status lists. */
export const isValidCallStatus = (v: string) => (CALL_STATUS_PRESETS as readonly string[]).includes(v);
export const isValidPipelineStatus = (v: string) => (PIPELINE_STATUS_PRESETS as readonly string[]).includes(v);

/** True when this role may edit this field inline right now. */
export async function canEditLeadsheetField(
  role: string,
  action: LeadsheetEditAction,
): Promise<{ ok: boolean; reason?: string }> {
  const flags = await getPublicFlags();
  const r = normalizeRole(role);
  if (!flags.leadsheetEditRoles.includes(r)) {
    return { ok: false, reason: "Inline editing is disabled for your role by the Administrator." };
  }
  const enabled =
    action === "callStatus"
      ? flags.leadsheetEditCallStatusEnabled
      : action === "pipelineStatus"
        ? flags.leadsheetEditPipelineStatusEnabled
        : flags.leadsheetEditAssignedEnabled;
  if (!enabled) {
    return { ok: false, reason: "This inline editing option is disabled by the Administrator." };
  }
  return { ok: true };
}
