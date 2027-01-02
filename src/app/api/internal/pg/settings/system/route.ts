export const runtime = "nodejs";
import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { audit, fail, handleError, ok, methodNotAllowed } from "@/lib/api";
import { requireStaff } from "@/lib/auth";
import { isPopupTheme } from "@/lib/popup-presets";
import { isValidRoleList } from "@/lib/roles";
import { isValidMenuVisibility } from "@/lib/menu-visibility";
import { isValidNavLayout, isValidOrgVisibility } from "@/lib/nav-layout";
import { isAutoSyncConfig } from "@/lib/auto-sync";
import { SETTING_KEYS, getSettings, setSetting } from "@/lib/settings";
import { isValidScheduler } from "@/lib/cache-scheduler";
import { isValidWidgetTree } from "@/lib/widget-tree";

const isValidSchedulerJson = (v: string) => isValidScheduler(v);
const isValidWidgetTreeJson = (v: string) => isValidWidgetTree(v);
import { isAgentLeadsLayoutStyle } from "@/lib/my-leads";
import { isOpenLeadTheme, isValidLeadFieldOrderJson, isValidProspectInfoOrderJson } from "@/lib/my-leads-themes";
import { isValidAboutContent } from "@/lib/about-content";
import { isValidNotificationMatrix } from "@/lib/notification-matrix";
import { isValidDigitalIdConfig, isValidProgressConfig, isValidRibbonConfig, isValidToastConfig } from "@/lib/ui-config";
import { getDiagnostics } from "@/lib/diagnostics";
import { ensureTables } from "@/db/bootstrap";

export const dynamic = "force-dynamic";

const bool = (v: string) => v === "true" || v === "false";

/** Hard cap for the Turso audit write on a settings change. */
const AUDIT_TIMEOUT_MS = 4_000;

/**
 * Non-blocking, time-boxed Turso audit.
 *
 * Menu / visibility configuration updates (`role_menu_visibility`,
 * `platform_pages_layout`, `nav_layout`, …) must be logged to
 * `turso_audit_logs`, but a slow or unavailable Turso may NEVER delay or fail
 * the settings save. The promise is raced against a 4s deadline and every
 * outcome is swallowed: the caller saves to Supabase either way.
 */
function auditInBackground(promise: Promise<unknown>): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  void Promise.race([
    promise.catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, AUDIT_TIMEOUT_MS);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const ALLOWED: Record<string, (v: string) => boolean> = {
  [SETTING_KEYS.showHistoryToAgent]: bool,
  [SETTING_KEYS.clickQuotaEnabled]: bool,
  // system-wide daily click quota: integer 0 (= unlimited) .. 100000
  [SETTING_KEYS.dailyClickQuota]: (v) => /^\d+$/.test(v.trim()) && Number(v) <= 100000,
  [SETTING_KEYS.secureLinkEnabled]: bool,
  [SETTING_KEYS.securityGuardEnabled]: bool,
  [SETTING_KEYS.liveActivityEnabled]: bool,
  [SETTING_KEYS.popupEnabled]: bool,
  [SETTING_KEYS.popupType]: (v) => ["maintenance", "holiday", "greeting"].includes(v),
  [SETTING_KEYS.popupTitle]: (v) => v.trim().length >= 1 && v.length <= 120,
  [SETTING_KEYS.popupMessage]: (v) => v.trim().length >= 1 && v.length <= 1000,
  [SETTING_KEYS.popupTheme]: (v) => isPopupTheme(v.trim().toLowerCase()),
  [SETTING_KEYS.leadStatusDisplayMode]: (v) => v === "buttons" || v === "dropdown",
  [SETTING_KEYS.agentLeadsLayoutStyle]: (v) => isAgentLeadsLayoutStyle(v),
  [SETTING_KEYS.agentOpenLeadTheme]: (v) => isOpenLeadTheme(v),
  // JSON array of { id, visible, group } covering the 15 lead fields.
  [SETTING_KEYS.agentLeadFieldOrder]: (v) => isValidLeadFieldOrderJson(v),
  // Ordered JSON array of { id, visible } covering the 17 Prospect info fields.
  [SETTING_KEYS.agentProspectInfoOrder]: (v) => isValidProspectInfoOrderJson(v),
  [SETTING_KEYS.tursoOffloadEnabled]: bool,
  [SETTING_KEYS.aboutContent]: (v) => isValidAboutContent(v),
  [SETTING_KEYS.notificationRoleMatrix]: (v) => isValidNotificationMatrix(v),
  [SETTING_KEYS.publicIdVerificationEnabled]: bool,
  [SETTING_KEYS.digitalIdConfig]: (v) => isValidDigitalIdConfig(v),
  [SETTING_KEYS.topRibbonConfig]: (v) => isValidRibbonConfig(v),
  [SETTING_KEYS.progressBarConfig]: (v) => isValidProgressConfig(v),
  [SETTING_KEYS.toastStyleConfig]: (v) => isValidToastConfig(v),
  // Credential self-service master switches (Admin Control Panel).
  [SETTING_KEYS.allowEmailChange]: bool,
  [SETTING_KEYS.allowPasswordChange]: bool,
  // Comma-separated subset of ADMIN|MANAGER|HR|AGENT. Empty is allowed and means
  // "Leadsheet hidden from everyone" — a legitimate Admin choice.
  // Accepts CSV ("ADMIN,MANAGER") or a JSON array (["ADMIN","MANAGER"]).
  [SETTING_KEYS.nichesFilterAllowedRoles]: isValidRoleList,
  [SETTING_KEYS.userSyncRefreshEnabled]: bool,
  [SETTING_KEYS.leadsheetEditCallStatusEnabled]: bool,
  [SETTING_KEYS.leadsheetEditPipelineStatusEnabled]: bool,
  [SETTING_KEYS.leadsheetEditAssignedEnabled]: bool,
  [SETTING_KEYS.leadsheetEditRoles]: isValidRoleList,
  [SETTING_KEYS.timerEnabledRoles]: isValidRoleList,
  [SETTING_KEYS.activeTimeTrackerEnabled]: bool,
  [SETTING_KEYS.roleMenuVisibility]: isValidMenuVisibility,
  [SETTING_KEYS.platformPagesLayout]: isValidNavLayout,
  [SETTING_KEYS.navLayout]: isValidNavLayout,
  [SETTING_KEYS.profileHierarchyVisibility]: isValidOrgVisibility,
  [SETTING_KEYS.orgProfileVisibility]: isValidOrgVisibility,
  [SETTING_KEYS.autoSyncConfig]: isAutoSyncConfig,
  // Local-first cache policy + Admin panel widget tree: JSON documents written only by the
  // Admin Control Panel, validated shape-only so a partial save never wipes defaults.
  [SETTING_KEYS.cacheLoadScheduler]: (v) => isValidSchedulerJson(v),
  [SETTING_KEYS.adminWidgetTree]: (v) => isValidWidgetTreeJson(v),
};

export async function GET() {
  try {
    await ensureTables();
    const staff = await requireStaff();
    const values = await getSettings();

    const history = await db
      .select({
        id: users.id,
        name: users.name,
        role: users.role,
        updatedAt: sql<string>`to_char(${users.lastSeenAt}, 'YYYY-MM-DD')`,
      })
      .from(users)
      .where(eq(users.role, "AGENT"))
      .orderBy(desc(users.lastSeenAt))
      .limit(1);

    return ok({
      settings: values,
      viewer: { id: staff.id, role: staff.role, canEdit: staff.role === "ADMIN" || staff.role === "HR" },
      // DB connection + environment are ADMIN-only (values are masked server-side).
      diagnostics: staff.role === "ADMIN" ? await getDiagnostics() : null,
      meta: {
        [SETTING_KEYS.showHistoryToAgent]: {
          label: "Show History to Agent",
          description:
            "When off, agents see the masked banner 'Audit history · previous agents (anonymous)' and must request access.",
          lastTouchedLead: history[0]?.updatedAt ?? null,
        },
      },
    });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * PATCH { key, value }            — change one setting
 * PATCH { updates: { key: value } } — change several atomically-validated settings
 */
export async function PATCH(request: Request) {
  try {
    await ensureTables();
    const staff = await requireStaff();
    if (staff.role !== "ADMIN" && staff.role !== "HR") {
      return fail("Only ADMIN or HR can change system settings", 403);
    }
    const body = (await request.json()) as {
      key?: string;
      value?: string;
      updates?: Record<string, unknown>;
    };

    const entries: Array<[string, string]> = body.updates
      ? Object.entries(body.updates).map(([k, v]) => [k, String(v ?? "")] as [string, string])
      : [[String(body.key ?? ""), String(body.value ?? "")]];

    if (entries.length === 0) return fail("Nothing to update", 422);
    for (const [key, value] of entries) {
      if (!ALLOWED[key]) return fail(`Unknown or unsupported setting: ${key}`, 422);
      if (!ALLOWED[key](value)) return fail(`Invalid value for ${key}`, 422);
    }

    for (const [key, value] of entries) {
      await setSetting(key, value, staff.id);
      // Fire-and-forget with a 4s cap — the Supabase write above is already
      // committed, so Turso latency can never hold up or break this response.
      auditInBackground(
        audit({
          actorId: staff.id,
          actorRole: staff.role,
          action: key === SETTING_KEYS.roleMenuVisibility || key === SETTING_KEYS.platformPagesLayout || key === SETTING_KEYS.navLayout
            ? "MENU_VISIBILITY_UPDATED"
            : "SETTING_UPDATED",
          detail: `${key} = ${key.startsWith("popup_") && key !== SETTING_KEYS.popupEnabled ? "(updated)" : value}`,
          meta: { key },
        }),
      );
    }

    return ok({ updated: entries.map(([k]) => k), settings: await getSettings() });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, PATCH, OPTIONS" } });
}

/* ------------------------------------------------------------------ */
/* Unsupported verbs answer structured JSON instead of a plain 405.      */
/* ------------------------------------------------------------------ */
export function POST(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
export function PUT(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
export function DELETE(req: Request) {
  return methodNotAllowed(["GET", "PATCH"], req?.method);
}
