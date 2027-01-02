/**
 * `/about` platform content — Admin-editable, SAP-style reader model.
 *
 * Stored as one JSON setting (`system_settings.about_content`) with the same
 * Draft / Published semantics as SAP policies, so an Admin can prepare an
 * update and publish it deliberately.
 *
 * Client-safe (no DB / React / Node built-ins).
 */

export type AboutSection = { heading: string; body: string };

export type AboutContent = {
  /** Draft content is only visible to staff inside the editor. */
  status: "draft" | "published";
  missionTitle: string;
  missionBody: string;
  sections: AboutSection[];
  supportUrl: string;
  supportEmail: string;
  /** Marketing / product tagline shown under the platform name. */
  tagline: string;
  updatedAt?: string | null;
  updatedByName?: string | null;
};

export const DEFAULT_ABOUT_CONTENT: AboutContent = {
  status: "published",
  tagline: "Telecalling CRM & HR Suite",
  missionTitle: "Our mission",
  missionBody:
    "Auto Growth Systems gives telecalling teams one clean workspace for leads, call notes, approvals, payouts and compliance.\n\nEvery lead is traceable from research to close, every status change is audited, and every role sees exactly what it needs — nothing more. The platform is built to be fast on a mobile at a call desk, and complete enough for a sales floor of hundreds of agents.",
  sections: [
    {
      heading: "What this platform covers",
      body:
        "Lead research and assignment, the agent My Leads workspace, the lead sheet and pipeline, approvals and payouts, broadcasts and popups, SAP policies, roadmaps, support tickets, audit trails and the Admin Control Panel.",
    },
    {
      heading: "Security & data",
      body:
        "Role-based access control with a per-role field visibility matrix, signed session cookies, a security guard on sensitive screens, and a dual audit trail: business data in Supabase PostgreSQL and immutable audit events in Turso.",
    },
    {
      heading: "Getting help",
      body:
        "Use the Support / Helpdesk desk inside the app for anything blocking your work. Operational rules live in SAP; planned work lives on the Roadmap. For release history, scroll to the changelog below.",
    },
  ],
  supportUrl: "/tickets",
  supportEmail: "",
  updatedAt: null,
  updatedByName: null,
};

const str = (v: unknown, max: number, fallback = ""): string => {
  if (typeof v !== "string") return fallback;
  const t = v.trim();
  return t ? t.slice(0, max) : fallback;
};

/** Tolerant parser — every field falls back to the default. */
export function parseAboutContent(raw: string | null | undefined): AboutContent {
  const base: AboutContent = { ...DEFAULT_ABOUT_CONTENT, sections: DEFAULT_ABOUT_CONTENT.sections.map((x) => ({ ...x })) };
  const text = (raw ?? "").trim();
  if (!text) return base;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return base;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;
  let rec = parsed as Record<string, unknown>;

  // Companion shape: `{ published: {…}, draft: {…} | null, publishedAt, updatedBy }`.
  // When that shape is found, read the published copy (or the draft when nothing
  // is published yet) and map its field names onto this model so /about always
  // shows real content whichever writer touched the row last.
  if (rec.published && typeof rec.published === "object" && !Array.isArray(rec.published)) {
    const pub = rec.published as Record<string, unknown>;
    const draft = rec.draft && typeof rec.draft === "object" && !Array.isArray(rec.draft) ? (rec.draft as Record<string, unknown>) : null;
    const body = draft ?? pub;
    const policies = Array.isArray(body.policies)
      ? body.policies
          .map((item) => {
            if (typeof item === "string") return { heading: "Policy", body: item };
            if (!item || typeof item !== "object") return null;
            const o = item as Record<string, unknown>;
            const heading = str(o.heading ?? o.title ?? o.name, 120);
            const text = str(o.body ?? o.description ?? o.text, 4000);
            return heading && text ? { heading, body: text } : null;
          })
          .filter((x): x is AboutSection => Boolean(x))
      : [];
    const modules = Array.isArray(body.activeModules) ? body.activeModules.filter((m) => typeof m === "string") : [];
    const mission = str(body.mission, 6000, base.missionBody);
    const overview = str(body.overview, 4000, "");
    return {
      status: draft && !rec.published ? "draft" : "published",
      tagline: str(body.tagline, 160, base.tagline),
      missionTitle: str(body.missionTitle, 120, base.missionTitle),
      missionBody: [mission, overview].filter(Boolean).join("\n\n") || base.missionBody,
      sections: policies.length > 0 ? policies.slice(0, 12) : modules.length > 0 ? [{ heading: "Active modules", body: modules.join(" · ") }] : base.sections,
      supportUrl: str(body.supportUrl, 300, base.supportUrl),
      supportEmail: str(body.supportEmail, 160, base.supportEmail),
      updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : null,
      updatedByName: typeof rec.updatedBy === "string" ? rec.updatedBy.slice(0, 120) : null,
    };
  }

  const sections: AboutSection[] = Array.isArray(rec.sections)
    ? rec.sections
        .slice(0, 12)
        .map((s) => {
          if (!s || typeof s !== "object") return null;
          const o = s as Record<string, unknown>;
          const heading = str(o.heading, 120);
          const body = str(o.body, 4000);
          return heading && body ? { heading, body } : null;
        })
        .filter((s): s is AboutSection => Boolean(s))
    : base.sections;
  return {
    status: rec.status === "draft" ? "draft" : "published",
    missionTitle: str(rec.missionTitle, 120, base.missionTitle),
    missionBody: str(rec.missionBody, 6000, base.missionBody),
    sections: sections.length > 0 ? sections : base.sections,
    supportUrl: str(rec.supportUrl, 300, base.supportUrl),
    supportEmail: str(rec.supportEmail, 160, base.supportEmail),
    tagline: str(rec.tagline, 160, base.tagline),
    updatedAt: typeof rec.updatedAt === "string" ? rec.updatedAt : null,
    updatedByName: typeof rec.updatedByName === "string" ? rec.updatedByName.slice(0, 120) : null,
  };
}

export function serializeAboutContent(content: AboutContent): string {
  return JSON.stringify(content);
}

/** Shape validation for the API (empty string = reset to defaults). */
export function isValidAboutContent(raw: string): boolean {
  if (!raw || !raw.trim()) return true;
  if (raw.length > 30000) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const rec = parsed as Record<string, unknown>;
  if (rec.status !== undefined && rec.status !== "draft" && rec.status !== "published") return false;
  if (rec.sections !== undefined) {
    if (!Array.isArray(rec.sections) || rec.sections.length > 12) return false;
    for (const s of rec.sections) {
      if (!s || typeof s !== "object") return false;
      const o = s as Record<string, unknown>;
      if (typeof o.heading !== "string" || typeof o.body !== "string") return false;
    }
  }
  if (rec.supportUrl !== undefined && typeof rec.supportUrl !== "string") return false;
  return true;
}
