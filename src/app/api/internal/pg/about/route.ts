export const runtime = "nodejs";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { appVersions } from "@/db/schema";
import { ensureTables } from "@/db/bootstrap";
import { fail, handleError, ok } from "@/lib/api";
import { requireUser } from "@/lib/auth";
import { logAdminAudit } from "@/lib/activity-log";
import { parseAboutContent, serializeAboutContent, type AboutContent } from "@/lib/about-content";
import { isReleaseType, parseChanges, sortVersions, type AppVersion } from "@/lib/app-version";
import { SETTING_KEYS, getSetting, invalidateSettings, setSetting } from "@/lib/settings";
import { MENU_MATRIX } from "@/lib/menu-visibility";

export const dynamic = "force-dynamic";

/**
 * /api/about — the `/about` reader data.
 *
 *  GET   → platform content (published for everyone; staff also get the draft),
 *          system info summary and the FULL version/changelog history.
 *  PATCH → update the platform content (ADMIN). Draft / Published like SAP.
 *  PUT   → same as PATCH.
 */

const APP_NAME = "Auto Growth Systems";
const APP_TAGLINE = "Telecalling CRM & HR Suite";

function toVersion(row: typeof appVersions.$inferSelect): AppVersion {
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    releaseTitle: row.releaseTitle ?? "",
    releaseType: isReleaseType(row.releaseType) ? row.releaseType : "minor",
    releaseDate: row.releaseDate ? new Date(row.releaseDate).toISOString() : new Date().toISOString(),
    summary: row.summary ?? "",
    changes: parseChanges(row.changes),
    status: row.status === "draft" ? "draft" : "published",
    createdByName: row.createdByName ?? null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : new Date().toISOString(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : new Date().toISOString(),
  };
}

export async function GET() {
  try {
    const user = await requireUser();
    await ensureTables();
    const isStaff = user.role === "ADMIN" || user.role === "HR" || user.role === "MANAGER";

    const [rawContent, rows, lastSyncedAt] = await Promise.all([
      getSetting(SETTING_KEYS.aboutContent).catch(() => ""),
      db.select().from(appVersions).orderBy(desc(appVersions.releaseDate), desc(appVersions.id)).catch(() => []),
      getSetting("last_synced_at").catch(() => ""),
    ]);

    const stored = parseAboutContent(rawContent);
    // Draft content is only exposed to staff (the editor); agents always read
    // the last published text.
    const content: AboutContent = isStaff ? stored : { ...stored, status: "published" };
    const all = sortVersions(rows.map(toVersion));
    const published = all.filter((v) => v.status === "published");
    const active = published[0] ?? null;

    return ok({
      about: content,
      hasCustomContent: Boolean(rawContent && rawContent.trim()),
      versions: isStaff ? all : published,
      activeVersion: active,
      counts: {
        total: all.length,
        published: published.length,
        draft: all.length - published.length,
      },
      system: {
        appName: APP_NAME,
        tagline: content.tagline || APP_TAGLINE,
        activeVersion: active?.versionNumber ?? "v1.0.0",
        lastUpdated: active?.releaseDate ?? content.updatedAt ?? null,
        lastSyncedAt: lastSyncedAt || null,
        activeModules: MENU_MATRIX.length,
        supportUrl: content.supportUrl || "/tickets",
        supportEmail: content.supportEmail || null,
        environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "production",
      },
      canEdit: user.role === "ADMIN",
      viewer: { id: user.id, role: user.role, name: user.name },
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireUser();
    if (user.role !== "ADMIN") return fail("Only an Admin can update the About page content", 403);
    await ensureTables();

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const incoming = (body.content ?? body) as Record<string, unknown>;
    const next = parseAboutContent(
      JSON.stringify({
        ...incoming,
        updatedAt: new Date().toISOString(),
        updatedByName: user.name ?? null,
      }),
    );
    // Support an explicit "reset to defaults" action.
    const reset = body.reset === true;
    const value = reset ? "" : serializeAboutContent(next);

    if (value.length > 30000) return fail("About content is too long", 422);
    await setSetting(SETTING_KEYS.aboutContent, value, user.id);
    invalidateSettings();

    void logAdminAudit({
      admin: { id: user.id, name: user.name ?? "Admin", role: user.role },
      action: reset ? "ABOUT_CONTENT_RESET" : "ABOUT_CONTENT_UPDATED",
      targetType: "about_content",
      targetId: "about",
      detail: reset
        ? "About page content reset to the built-in defaults"
        : `About content saved (${next.status}) — ${next.sections.length} section(s)`,
      meta: { status: next.status, sections: next.sections.length },
      request,
    }).catch(() => undefined);

    return ok({ ok: true, about: parseAboutContent(value), hasCustomContent: Boolean(value) });
  } catch (error) {
    return handleError(error);
  }
}

export const PUT = PATCH;
/** POST behaves like PATCH (an update/upsert) — no 405 for a mis-configured client. */
export const POST = PATCH;

/** DELETE never wipes content silently; it answers with the supported reset path. */
export async function DELETE() {
  return ok({
    ok: false,
    error: "Nothing was deleted. Use PATCH { \"reset\": true } to restore the built-in About content.",
  });
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, OPTIONS" } });
}
