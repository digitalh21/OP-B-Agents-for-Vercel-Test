/**
 * Automated Dynamic Queue Number for agent requests.
 *
 * Deterministic and cron-free: a ticket stores `initial_queue_no` (the number
 * shown when it was created) and `queue_step_minutes` (how many minutes each
 * "-1" step takes). The displayed queue number is then a pure function of
 * those two values and `created_at`, so it survives refreshes, needs no
 * background job and can never drift between clients.
 *
 *   base      : the first active request starts between 40 and 60
 *   increment : every further request adds +10 … +20 on top of the previous one
 *   countdown : -1 every 2–3 minutes, never below 1
 */
export const QUEUE_BASE_MIN = 40;
export const QUEUE_BASE_MAX = 60;
export const QUEUE_INCREMENT_MIN = 10;
export const QUEUE_INCREMENT_MAX = 20;
export const QUEUE_STEP_MINUTES_MIN = 2;
export const QUEUE_STEP_MINUTES_MAX = 3;

const randInt = (min: number, max: number) => min + Math.floor(Math.random() * (max - min + 1));

/** First request in the queue: 40–60. */
export function firstQueueNumber(): number {
  return randInt(QUEUE_BASE_MIN, QUEUE_BASE_MAX);
}

/** Each additional request: previous + 10…20. */
export function nextQueueNumber(previous: number | null | undefined): number {
  const base = Number.isFinite(Number(previous)) && Number(previous) > 0 ? Number(previous) : firstQueueNumber();
  return base + randInt(QUEUE_INCREMENT_MIN, QUEUE_INCREMENT_MAX);
}

/** Minutes per -1 step: 2 or 3. */
export function queueStepMinutes(): number {
  return randInt(QUEUE_STEP_MINUTES_MIN, QUEUE_STEP_MINUTES_MAX);
}

/**
 * The queue number to display right now.
 *
 *   current = max(1, initial - floor(elapsedMinutes / stepMinutes))
 */
export function computeQueueNo(
  initialQueueNo: number | null | undefined,
  stepMinutes: number | null | undefined,
  createdAt: string | Date | null | undefined,
  now: number = Date.now(),
  /** Management "Edit Queue #" override — wins over the countdown. */
  override?: number | null,
): number | null {
  // An explicit override always wins (it is what Management last set).
  const ov = override === null || override === undefined ? NaN : Number(override);
  if (Number.isFinite(ov) && ov >= 1) return Math.round(ov);
  const initial = Number(initialQueueNo);
  if (!Number.isFinite(initial) || initial < 1) return null;
  const step = Math.max(1, Number(stepMinutes) || QUEUE_STEP_MINUTES_MIN);
  const created = createdAt instanceof Date ? createdAt.getTime() : createdAt ? new Date(createdAt).getTime() : NaN;
  if (!Number.isFinite(created)) return Math.round(initial);
  const elapsedMinutes = Math.max(0, (now - created) / 60_000);
  const steps = Math.floor(elapsedMinutes / step);
  return Math.max(1, Math.round(initial) - steps);
}

/** ms until the displayed queue number next drops (for a cheap local tick). */
export function msUntilNextQueueStep(
  stepMinutes: number | null | undefined,
  createdAt: string | Date | null | undefined,
  now: number = Date.now(),
): number {
  const step = Math.max(1, Number(stepMinutes) || QUEUE_STEP_MINUTES_MIN);
  const created = createdAt instanceof Date ? createdAt.getTime() : createdAt ? new Date(createdAt).getTime() : NaN;
  if (!Number.isFinite(created)) return step * 60_000;
  const period = step * 60_000;
  const since = Math.max(0, now - created);
  return period - (since % period);
}

/**
 * Deterministic queue values for rows that do NOT carry their own columns
 * (approvals, lead requests, corrections…). Derived purely from the row id so
 * every client computes the same number without extra storage:
 *   base  : 40 + (id % 21)  → 40…60
 *   step  : 2 + (id % 2)    → 2 or 3 minutes per -1
 */
export function deriveInitialQueueNo(id: number | string): number {
  const n = Math.abs(Number(id) || 0);
  return 40 + (n % 21);
}

export function deriveStepMinutes(id: number | string): number {
  const n = Math.abs(Number(id) || 0);
  return 2 + (n % 2);
}
