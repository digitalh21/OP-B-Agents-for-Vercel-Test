/**
 * Sidebar layout overrides — Admin Control Panel → Agents & HR → Platform Pages
 * & Menu Manager.
 *
 * Stored as one JSON setting (`nav_layout`) so reordering, renaming, re-iconing
 * and globally hiding a menu never requires a schema change:
 *
 *   { "order": ["/dashboard", "/agent", ...],
 *     "labels": { "/agents": "Team & Payouts" },
 *     "icons":  { "/agents": "users" },
 *     "hidden": ["/automation"] }
 *
 * Per-role visibility keeps living in `role_menu_visibility` (the existing
 * Role Menu & Route Visibility Matrix) — this module only owns ORDER, LABELS,
 * ICONS and the global show/hide switch.
 *
 * Dependency-free so the server layout and the client manager can both use it.
 */

export type NavLayout = {
  /** hrefs in the Admin's preferred order; unknown/missing ones fall back to source order */
  order: string[];
  /** per-href display label override */
  labels: Record<string, string>;
  /** per-href icon key override (must exist in the shell's ICONS map) */
  icons: Record<string, string>;
  /** hrefs hidden for EVERY role */
  hidden: string[];
};

export const EMPTY_NAV_LAYOUT: NavLayout = { order: [], labels: {}, icons: {}, hidden: [] };

/** Icon keys the sidebar can render (mirrors ICONS in app-shell.tsx). */
export const NAV_ICON_KEYS = [
  "grid",
  "phone",
  "table",
  "wallet",
  "id-card",
  "flask",
  "kanban",
  "badge-check",
  "inbox",
  "users",
  "tags",
  "megaphone",
  "folder",
  "scroll",
  "timer",
  "settings",
  "alert",
  "award",
  "sliders",
  "radio",
  "bell",
  "map",
  "roadmap",
  "book-open",
  "info",
  "sap",
] as const;

const MAX_LABEL = 60;
/** A menu href is a rooted path with no scheme; "/agents/*" style entries are allowed. */
const HREF_RE = /^\/[A-Za-z0-9\-/_.*?=]*$/;

const cleanLabel = (v: unknown): string => String(v ?? "").trim().slice(0, MAX_LABEL);

export function parseNavLayout(raw: string | undefined | null): NavLayout {
  const text = (raw ?? "").trim();
  if (!text) return { ...EMPTY_NAV_LAYOUT };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ...EMPTY_NAV_LAYOUT };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...EMPTY_NAV_LAYOUT };
  const obj = parsed as Record<string, unknown>;

  const order = Array.isArray(obj.order)
    ? [...new Set(obj.order.map((v) => String(v).trim()).filter((v) => HREF_RE.test(v)))]
    : [];

  const map = (value: unknown, validate: (v: string) => boolean): Record<string, string> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const key = String(k).trim();
      const val = String(v ?? "").trim();
      if (HREF_RE.test(key) && val && validate(val)) out[key] = val;
    }
    return out;
  };

  const hidden = Array.isArray(obj.hidden)
    ? [...new Set(obj.hidden.map((v) => String(v).trim()).filter((v) => HREF_RE.test(v)))]
    : [];

  return {
    order,
    labels: map(obj.labels, (v) => cleanLabel(v).length > 0),
    icons: map(obj.icons, (v) => (NAV_ICON_KEYS as readonly string[]).includes(v)),
    hidden,
  };
}

export function serializeNavLayout(layout: NavLayout): string {
  const order = [...new Set(layout.order.filter((h) => HREF_RE.test(h)))];
  const labels: Record<string, string> = {};
  for (const [href, label] of Object.entries(layout.labels)) {
    const text = cleanLabel(label);
    if (HREF_RE.test(href) && text) labels[href] = text;
  }
  const icons: Record<string, string> = {};
  for (const [href, icon] of Object.entries(layout.icons)) {
    if (HREF_RE.test(href) && (NAV_ICON_KEYS as readonly string[]).includes(icon)) icons[href] = icon;
  }
  const hidden = [...new Set(layout.hidden.filter((h) => HREF_RE.test(h)))];
  return JSON.stringify({ order, labels, icons, hidden });
}

/** True when a stored value is a well-formed layout (used by the settings API). */
export function isValidNavLayout(raw: string): boolean {
  const text = raw.trim();
  if (!text) return true;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  if (obj.order !== undefined && !Array.isArray(obj.order)) return false;
  if (obj.hidden !== undefined && !Array.isArray(obj.hidden)) return false;
  if (obj.labels !== undefined && (typeof obj.labels !== "object" || Array.isArray(obj.labels))) return false;
  if (obj.icons !== undefined && (typeof obj.icons !== "object" || Array.isArray(obj.icons))) return false;
  return serializeNavLayout(parseNavLayout(text)).length <= 20000;
}

export type LayoutItem = { href: string; label: string; icon: string };

/**
 * Applies the Admin's layout to the role-filtered navigation:
 * hidden entries are dropped, then the saved order is honoured (entries the
 * Admin never dragged keep their built-in relative order at the end).
 */
export function applyNavLayout<T extends LayoutItem>(items: T[], layout?: NavLayout | null): T[] {
  if (!layout) return items;
  const hidden = new Set(layout.hidden);
  const ordered = items.filter((i) => !hidden.has(i.href));
  if (layout.order.length === 0) return ordered.map((i) => decorate(i, layout));
  const rank = new Map(layout.order.map((href, index) => [href, index]));
  return ordered
    .map((item, index) => ({ item, index, rank: rank.get(item.href) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map(({ item }) => decorate(item, layout));
}

function decorate<T extends LayoutItem>(item: T, layout: NavLayout): T {
  return {
    ...item,
    label: layout.labels[item.href] ?? item.label,
    icon: layout.icons[item.href] ?? item.icon,
  };
}

/* ------------------------------------------------------------------ */
/* Profile visibility (Org Hierarchy tab)                              */
/* ------------------------------------------------------------------ */

export type OrgVisibility = { admin: boolean; manager: boolean; teamLead: boolean };

export const DEFAULT_ORG_VISIBILITY: OrgVisibility = { admin: true, manager: true, teamLead: true };

export function parseOrgVisibility(raw: string | undefined | null): OrgVisibility {
  const text = (raw ?? "").trim();
  if (!text) return { ...DEFAULT_ORG_VISIBILITY };
  try {
    const parsed = JSON.parse(text) as Partial<Record<keyof OrgVisibility, unknown>>;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_ORG_VISIBILITY };
    const flag = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
    return {
      admin: flag(parsed.admin, DEFAULT_ORG_VISIBILITY.admin),
      manager: flag(parsed.manager, DEFAULT_ORG_VISIBILITY.manager),
      teamLead: flag(parsed.teamLead, DEFAULT_ORG_VISIBILITY.teamLead),
    };
  } catch {
    return { ...DEFAULT_ORG_VISIBILITY };
  }
}

export function isValidOrgVisibility(raw: string): boolean {
  const text = raw.trim();
  if (!text) return true;
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    return ["admin", "manager", "teamLead"].every((k) => parsed[k] === undefined || typeof parsed[k] === "boolean");
  } catch {
    return false;
  }
}
