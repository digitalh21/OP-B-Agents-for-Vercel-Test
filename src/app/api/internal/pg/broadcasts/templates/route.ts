import { NextResponse } from "next/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { broadcastTemplates } from "@/db/schema";
import { audit, fail, handleError, ok } from "@/lib/api";
import { requireRole, requireStaff } from "@/lib/auth";
import { ensureTables } from "@/db/bootstrap";
import { seedModeTemplates, seedPresetTemplates } from "@/lib/broadcast-template-seed";

const TEMPLATE_MODES = ["SINGLE", "MULTI_DATE", "DRIP", "WEEKLY"] as const;
const DISPLAY_FORMATS = ["TEXT", "IMAGE", "AUDIO", "VIDEO"] as const;

/** Falls back to whichever media URL is present, then to TEXT. */
function normFormat(v: unknown, img?: unknown, aud?: unknown, vid?: unknown): string {
  const collapsed = String(v ?? "").trim().toUpperCase().replace(/[\s_-]+/g, "");
  const raw = collapsed === "TEXTONLY" ? "TEXT" : String(v ?? "").trim().toUpperCase();
  if ((DISPLAY_FORMATS as readonly string[]).includes(raw)) return raw;
  if (img) return "IMAGE";
  if (aud) return "AUDIO";
  if (vid) return "VIDEO";
  return "TEXT";
}

function normMode(v: unknown): string {
  const raw = String(v ?? "").trim().toUpperCase();
  return (TEMPLATE_MODES as readonly string[]).includes(raw) ? raw : "SINGLE";
}

/**
 * Sanitizes a template's slot list. Stored as jsonb so one template can carry a
 * whole multi-date / drip / weekly campaign; capped so a bad payload cannot bloat
 * the row.
 */
function normalizeSteps(v: unknown): unknown[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 60).map((raw) => {
    const st = (raw ?? {}) as Record<string, unknown>;
    const str = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : null);
    return {
      title: str(st.title, 160) ?? "",
      body: str(st.body, 4000) ?? "",
      dayOffset: Number.isFinite(Number(st.dayOffset)) ? Math.max(0, Math.min(365, Number(st.dayOffset))) : 0,
      timeOfDay: /^\d{1,2}:\d{2}$/.test(String(st.timeOfDay ?? "")) ? String(st.timeOfDay) : "10:00",
      weekdays: /^[1-7](,[1-7])*$/.test(String(st.weekdays ?? "")) ? String(st.weekdays) : null,
      displayFormat: normFormat(st.displayFormat, st.imageUrl, st.audioUrl, st.videoUrl),
      imageUrl: str(st.imageUrl, 2000),
      audioUrl: str(st.audioUrl, 2000),
      videoUrl: str(st.videoUrl, 2000),
    };
  });
}

/**
 * Broadcast Templates manager (management only).
 *
 * GET returns all templates and lazily installs the pre-made starter set on
 * first use. POST/PATCH/DELETE let management create and edit custom ones.
 * "Use" on the client simply pre-fills the New Broadcast form from a row.
 */
const PREMADE: Array<{
  title: string;
  body: string;
  kind: "POPUP" | "BANNER";
  imageUrl?: string;
  audioUrl?: string;
}> = [
  {
    title: "Daily Huddle in 15 Minutes",
    body: "Team, our daily huddle starts in 15 minutes. Please wrap up your current call, keep today's closure numbers handy, and join with your pipeline update ready.",
    kind: "POPUP",
  },
  {
    title: "Fresh Lead Batch Assigned",
    body: "A new batch of leads has been dropped into the pool for your niche. First touches are expected within the next 2 hours — open your console and start dialing.",
    kind: "POPUP",
  },
  {
    title: "Payout Cycle Notice",
    body: "This week's payout cycle closes Friday 6 PM IST. Make sure your KYC documents and bank/UPI details are verified — unverified accounts roll over to the next cycle.",
    kind: "BANNER",
  },
  {
    title: "Weekend Target Push",
    body: "Weekend sprint is ON. Everyone who closes 3+ deals by Sunday night earns the Tier-5 accelerator bonus on top of regular commission. Let's finish the week strong!",
    kind: "POPUP",
  },
  {
    title: "KYC Documents Pending",
    body: "Reminder: agents with pending KYC (Aadhaar, PAN or marksheet) will have payouts paused from Monday. Upload your documents today from Profile → KYC.",
    kind: "BANNER",
  },
];

async function ensurePremadeTemplates() {
  const rows = await db
    .select({ id: broadcastTemplates.id })
    .from(broadcastTemplates)
    .limit(1);
  if (rows.length > 0) return;
  for (const t of PREMADE) {
    await db.insert(broadcastTemplates).values({
      title: t.title,
      body: t.body,
      kind: t.kind,
      imageUrl: t.imageUrl ?? null,
      audioUrl: t.audioUrl ?? null,
      createdBy: null,
    });
  }
}

/** GET — staff: list templates (auto-seeding the pre-made set when empty). */
export async function GET() {
  try {
    await ensureTables();
    await requireStaff();
    await ensurePremadeTemplates();
    // Seeds the 12 demo Multi-Date / Drip / Weekly templates. Runs through
    // Drizzle with parameterized values and swallows its own errors, so a bad row
    // can never fail the request (a raw multi-row INSERT in the bootstrap once
    // took the whole app down — see src/lib/broadcast-template-seed.ts).
    await seedModeTemplates().catch((e) => console.error("[templates] seed failed", e instanceof Error ? e.message : e));
    await seedPresetTemplates().catch((e) => console.error("[templates] preset seed failed", e instanceof Error ? e.message : e));
    const rows = await db
      .select()
      .from(broadcastTemplates)
      .orderBy(desc(broadcastTemplates.createdAt))
      .limit(200);
    return ok({ rows });
  } catch (error) {
    return handleError(error);
  }
}

/** POST — staff: create a custom template. */
export async function POST(request: Request) {
  try {
    await ensureTables();
    const staff = await requireStaff();
    const body = (await request.json()) as {
      title?: string;
      body?: string;
      kind?: string;
      imageUrl?: string | null;
      audioUrl?: string | null;
      videoUrl?: string | null;
      displayFormat?: string | null;
      mode?: string | null;
      steps?: unknown;
    };
    const title = (body.title ?? "").trim();
    const text = (body.body ?? "").trim();
    if (title.length < 3) return fail("Title must be at least 3 characters", 422);
    if (text.length < 3) return fail("Body must be at least 3 characters", 422);

    const clean = (v: unknown) => {
      if (typeof v !== "string") return null;
      const t = v.trim();
      // Absolute media URLs, or the access-controlled B2 proxy path
      // (/api/files/<id>) that /api/upload returns for private buckets.
      return /^https?:\/\//i.test(t) || /^\/api\/files\/\d+$/.test(t) ? t.slice(0, 2000) : null;
    };

    const uiType = typeof (body as any).type === "string" ? String((body as any).type).trim().toLowerCase() : "";
    const theme = typeof (body as any).theme === "string" ? String((body as any).theme).trim().toLowerCase() : "royal_blue";
    const resolvedType = uiType || (body.kind === "BANNER" ? "site_banner" : "dismissible_popup");
    const kindFromType = (resolvedType === "site_banner") ? "BANNER" : "POPUP";
    const [row] = await db
      .insert(broadcastTemplates)
      .values({
        title,
        body: text,
        kind: body.kind === "BANNER" ? "BANNER" : kindFromType,
        imageUrl: clean(body.imageUrl),
        audioUrl: clean(body.audioUrl),
        videoUrl: clean(body.videoUrl),
        displayFormat: normFormat(body.displayFormat, body.imageUrl, body.audioUrl, body.videoUrl),
        mediaType: normFormat(body.displayFormat, body.imageUrl, body.audioUrl, body.videoUrl),
        mode: normMode(body.mode),
        steps: normalizeSteps(body.steps),
        theme: theme || "royal_blue",
        type: resolvedType,
        createdBy: staff.id,
        updatedBy: staff.id,
      })
      .returning();

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "BROADCAST_TEMPLATE_CREATED",
      detail: title,
      meta: { templateId: row!.id },
    });
    return ok({ template: row }, 201);
  } catch (error) {
    return handleError(error);
  }
}

/** PATCH — staff: edit a template (including the pre-made ones). */
export async function PATCH(request: Request) {
  try {
    await ensureTables();
    const staff = await requireStaff();
    const body = (await request.json()) as {
      id?: number;
      title?: string;
      body?: string;
      kind?: string;
      imageUrl?: string | null;
      audioUrl?: string | null;
      videoUrl?: string | null;
      displayFormat?: string | null;
      mode?: string | null;
      steps?: unknown;
    };
    const id = Number(body.id ?? 0);
    if (!id) return fail("id is required", 422);

    const clean = (v: unknown) => {
      if (typeof v !== "string") return null;
      const t = v.trim();
      // Absolute media URLs, or the access-controlled B2 proxy path
      // (/api/files/<id>) that /api/upload returns for private buckets.
      return /^https?:\/\//i.test(t) || /^\/api\/files\/\d+$/.test(t) ? t.slice(0, 2000) : null;
    };

    const patch: Record<string, unknown> = { updatedAt: new Date(), updatedBy: staff.id };
    if (typeof body.title === "string" && body.title.trim().length >= 3) patch.title = body.title.trim();
    if (typeof body.body === "string" && body.body.trim().length >= 3) patch.body = body.body.trim();
    if (body.kind === "BANNER" || body.kind === "POPUP") patch.kind = body.kind;
    if (body.imageUrl !== undefined) patch.imageUrl = clean(body.imageUrl);
    if (body.audioUrl !== undefined) patch.audioUrl = clean(body.audioUrl);
    if (body.videoUrl !== undefined) patch.videoUrl = clean(body.videoUrl);
    if (body.displayFormat !== undefined) {
      const fmt = normFormat(body.displayFormat, body.imageUrl, body.audioUrl, body.videoUrl);
      patch.displayFormat = fmt;
      patch.mediaType = fmt;
    }
    if (body.mode !== undefined) patch.mode = normMode(body.mode);
    if (body.steps !== undefined) patch.steps = normalizeSteps(body.steps);
    if (typeof (body as any).theme === "string") patch.theme = String((body as any).theme).trim().toLowerCase() || "royal_blue";
    if (typeof (body as any).type === "string") {
      const t = String((body as any).type).trim().toLowerCase();
      patch.type = t;
      if (t === "site_banner") patch.kind = "BANNER";
      if (t === "dismissible_popup" || t === "strict_lock" || t === "toast_card" || t === "slide_in_notice") patch.kind = "POPUP";
    }

    const [row] = await db
      .update(broadcastTemplates)
      .set(patch)
      .where(eq(broadcastTemplates.id, id))
      .returning();
    if (!row) return fail("Template not found", 404);

    await audit({
      actorId: staff.id,
      actorRole: staff.role,
      action: "BROADCAST_TEMPLATE_UPDATED",
      detail: row.title,
      meta: { templateId: id },
    });
    return ok({ template: row });
  } catch (error) {
    return handleError(error);
  }
}

/** DELETE — Admin only: remove a template. */
export async function DELETE(request: Request) {
  try {
    await ensureTables();
    const admin = await requireRole(["ADMIN"]);
    const id = Number(new URL(request.url).searchParams.get("id") ?? 0);
    if (!id) return fail("id is required", 422);
    await db.delete(broadcastTemplates).where(eq(broadcastTemplates.id, id));
    await audit({
      actorId: admin.id,
      actorRole: admin.role,
      action: "BROADCAST_TEMPLATE_DELETED",
      detail: `template #${id}`,
    });
    return ok({ deleted: true });
  } catch (error) {
    return handleError(error);
  }
}


export async function OPTIONS() {
  return new Response(null, { status: 204, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" } });
}

export async function PUT() {
  return NextResponse.json({ ok: false, error: "Method not allowed", allow: ["GET", "POST", "PATCH", "DELETE"] }, { status: 200, headers: { Allow: "GET, POST, PATCH, DELETE, OPTIONS" } });
}
