/**
 * Public Digital ID verification masking.
 *
 * The public `/verify-id` lookup NEVER receives raw personal data: the API
 * masks these four fields server-side so only the first two characters remain
 * visible and everything after is replaced by `*`.
 *
 *   ag************        (email)
 *   +9***********         (phone)
 *   25**                  (per-day limit)
 *   20**                  (since)
 */
export const MASK_CHAR = "*";
export const MASK_VISIBLE_CHARS = 2;

/** Keeps the first `visible` characters and masks the rest. */
export function maskFirst(value: unknown, visible: number = MASK_VISIBLE_CHARS, minMasked = 2): string {
  if (value === null || value === undefined) return "—";
  const text = String(value).trim();
  if (!text) return "—";
  const keep = Math.max(0, Math.min(visible, text.length));
  const maskedLength = Math.max(minMasked, text.length - keep);
  return `${text.slice(0, keep)}${MASK_CHAR.repeat(maskedLength)}`;
}

/** `ag****@*******.***` style email mask (first two characters visible). */
export function maskEmail(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "—";
  const keep = text.slice(0, MASK_VISIBLE_CHARS);
  return `${keep}${MASK_CHAR.repeat(Math.max(2, text.length - keep.length))}`;
}

/** `+9***********` — first two characters visible, the rest masked. */
export function maskPhone(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "—";
  return maskFirst(text, MASK_VISIBLE_CHARS, 4);
}

/** Per-day limit e.g. `25**`. */
export function maskLimit(value: unknown): string {
  if (value === null || value === undefined || String(value).trim() === "") return "—";
  const text = String(value).trim();
  return `${text.slice(0, MASK_VISIBLE_CHARS)}${MASK_CHAR.repeat(Math.max(2, text.length - Math.min(MASK_VISIBLE_CHARS, text.length)))}`;
}

/** "Since" year/date e.g. `20**`. */
export function maskSince(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "—";
  return `${text.slice(0, MASK_VISIBLE_CHARS)}${MASK_CHAR.repeat(Math.max(2, text.length - Math.min(MASK_VISIBLE_CHARS, text.length)))}`;
}
