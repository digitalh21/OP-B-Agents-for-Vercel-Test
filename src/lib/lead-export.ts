/**
 * CSV export for the standardized `leads` column set.
 *
 * Dependency-free so it can be imported by client components (the Research
 * workspace builds and downloads the file in the browser — no round-trip, no
 * server memory buffer for a large grid).
 */

/**
 * The 18 standardized lead columns, in the order the spec lists them, with `id`
 * first so an export can be traced back to a specific row.
 */
export const LEAD_EXPORT_COLUMNS = [
  "id",
  "lead_code",
  "city_keyword",
  "gmap_link",
  "title",
  "rating",
  "reviews",
  "niche_or_category",
  "opens_at",
  "mobile_no",
  "website_status",
  "website",
  "status_service",
  "call_status",
  "lead_status",
  "lead_close_amount",
  "assigned_agent_id",
  "created_at",
] as const;

export type ExportColumn = (typeof LEAD_EXPORT_COLUMNS)[number];

/** RFC 4180 field escaping: quotes doubled, value wrapped when it needs it. */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const s = value instanceof Date ? value.toISOString() : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Builds a CSV document from row objects using the canonical column order. */
export function toLeadCsv(rows: Array<Record<string, unknown>>, columns: readonly string[] = LEAD_EXPORT_COLUMNS): string {
  const head = columns.map(csvCell).join(",");
  const body = rows.map((r) => columns.map((c) => csvCell(r[c])).join(",")).join("\r\n");
  // BOM so Excel opens UTF-8 (rupee signs, em dashes) correctly.
  return `\uFEFF${head}\r\n${body}\r\n`;
}

/** Triggers a browser download of the given CSV text. */
export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Release the object URL on the next tick so the download has started.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**research-queue rows carry the same snake_case names as `leads`, plus staging
 * metadata; this stamps a filename with a UTC timestamp. */
export function exportFilename(prefix: string, scope: "all" | "selected"): string {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  return `${prefix}-${scope}-${stamp}.csv`;
}
