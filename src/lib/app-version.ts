/**
 * App Version & Release History vocabulary.
 *
 * Client-safe (no DB / React / Node built-ins): shared by the Admin version
 * manager, the /about reader and the API routes.
 */

export const RELEASE_TYPES = [
  { value: "major", label: "Major" },
  { value: "minor", label: "Minor" },
  { value: "patch", label: "Patch" },
  { value: "hotfix", label: "Hotfix" },
] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number]["value"];

export const CHANGE_TAGS = [
  { value: "added", label: "Added" },
  { value: "fixed", label: "Fixed" },
  { value: "improved", label: "Improved" },
  { value: "security", label: "Security" },
] as const;
export type ChangeTag = (typeof CHANGE_TAGS)[number]["value"];

export type AppVersionChange = { tag: ChangeTag; text: string };

export type AppVersion = {
  id: number;
  versionNumber: string;
  releaseTitle: string;
  releaseType: ReleaseType;
  releaseDate: string;
  summary: string;
  changes: AppVersionChange[];
  status: "draft" | "published";
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
};

export const isReleaseType = (v: unknown): v is ReleaseType =>
  typeof v === "string" && RELEASE_TYPES.some((r) => r.value === v);

export const isChangeTag = (v: unknown): v is ChangeTag =>
  typeof v === "string" && CHANGE_TAGS.some((c) => c.value === v);

export const releaseTypeLabel = (v: string | null | undefined) =>
  RELEASE_TYPES.find((r) => r.value === String(v ?? "").toLowerCase())?.label ?? "Minor";

export const changeTagLabel = (v: string | null | undefined) =>
  CHANGE_TAGS.find((c) => c.value === String(v ?? "").toLowerCase())?.label ?? "Added";

/** Tailwind classes per change tag (used by the /about changelog + admin list). */
export const CHANGE_TAG_CLASS: Record<ChangeTag, string> = {
  added: "border-emerald-200 bg-emerald-50 text-emerald-700",
  fixed: "border-blue-200 bg-blue-50 text-blue-700",
  improved: "border-violet-200 bg-violet-50 text-violet-700",
  security: "border-amber-200 bg-amber-50 text-amber-700",
};

export const RELEASE_TYPE_CLASS: Record<ReleaseType, string> = {
  major: "border-indigo-300 bg-indigo-600 text-white",
  minor: "border-blue-200 bg-blue-50 text-blue-700",
  patch: "border-slate-200 bg-slate-100 text-slate-700",
  hotfix: "border-rose-200 bg-rose-50 text-rose-700",
};

/** `v2.4.0` — accepts `2.4.0`, `v2.4.0`, `2.4.0-beta.1`. */
export function normalizeVersionNumber(raw: string): string {
  const v = String(raw ?? "").trim();
  if (!v) return "";
  return /^v/i.test(v) ? `v${v.slice(1)}` : `v${v}`;
}

export function isValidVersionNumber(raw: string): boolean {
  return /^v?\d+(\.\d+){0,3}(-[A-Za-z0-9.]+)?$/.test(String(raw ?? "").trim());
}

/** Tolerant parser: accepts `[{tag,text}]`, plain strings or `{type,description}`. */
export function parseChanges(value: unknown): AppVersionChange[] {
  let list: unknown = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return [];
    try {
      list = JSON.parse(text);
    } catch {
      return text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => ({ tag: "added" as ChangeTag, text: line.slice(0, 400) }));
    }
  }
  if (!Array.isArray(list)) return [];
  const out: AppVersionChange[] = [];
  for (const item of list.slice(0, 60)) {
    if (typeof item === "string") {
      if (item.trim()) out.push({ tag: "added", text: item.trim().slice(0, 400) });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const text = String(rec.text ?? rec.description ?? rec.change ?? "").trim();
    if (!text) continue;
    out.push({ tag: isChangeTag(rec.tag) ? rec.tag : isChangeTag(rec.type) ? rec.type : "added", text: text.slice(0, 400) });
  }
  return out;
}

/** Semver-ish compare (descending = newest first). */
export function compareVersions(a: string, b: string): number {
  const pa = String(a).replace(/^v/i, "").split("-")[0]!.split(".").map((n) => Number(n) || 0);
  const pb = String(b).replace(/^v/i, "").split("-")[0]!.split(".").map((n) => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Newest first: by release date, then by version number. */
export function sortVersions<T extends { releaseDate: string; versionNumber: string }>(list: T[]): T[] {
  return [...list].sort((x, y) => {
    const dx = new Date(x.releaseDate).getTime() || 0;
    const dy = new Date(y.releaseDate).getTime() || 0;
    if (dy !== dx) return dy - dx;
    return compareVersions(y.versionNumber, x.versionNumber);
  });
}

export function formatReleaseDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
