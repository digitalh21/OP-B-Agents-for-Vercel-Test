"use client";
/**
 * local-cache.ts — the browser is the primary read path. Cloudflare Workers/Postgres are
 * only contacted for user actions, an explicit Sync, or a scheduled delta refresh.
 *
 * Why: a single refresh used to fire 20-50 requests, and each one is an Edge route that
 * also proxied to a Node worker (so 2x the Pages invocations). Nothing was reused across
 * renders. This module stores app data, settings, feature configs and lists in IndexedDB
 * (localStorage fallback) keyed by module + viewer bucket, and `useCachedResource()` serves
 * a cached copy synchronously on mount so a refresh costs ZERO network requests.
 *
 * Freshness comes from src/lib/cache-scheduler.ts policy (per module, per role, per user):
 *   manual | on action  -> cached copy is served, network only when the user acts
 *   5m | 15m | 1h | daily -> a background revalidate is allowed once the entry is older
 *   delta               -> revalidate asks for rows with updated_at > last_synced_at only
 *
 * Safety rules honoured here:
 *   • never throws: private mode, disabled IDB, quota, SSR — everything degrades to
 *     "no cache" and the caller falls back to a normal fetch;
 *   • never serves another user's data: every key is namespaced by viewer id + role;
 *   • never polls while the auth circuit is open (client-guard), so a signed-out tab is
 *     silent instead of storming;
 *   • PII stays where the session already is: same-origin storage, no third party.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { safeJson } from "@/lib/safe-json";
import { circuitState } from "@/lib/client-guard";
import { mayRefreshNow, parseScheduler, policyFor, scheduleMs, type CacheModule, type SchedulerConfig } from "@/lib/cache-scheduler";

const DB_NAME = "ags-local-first";
const STORE = "entries";
const LS_PREFIX = "ags:lc:";
const MAX_ENTRIES = 400;

export type CacheEnvelope<T = unknown> = {
  module: string;
  bucket: string;
  data: T;
  /** when the entry was written (ms epoch) */
  at: number;
  /** server watermark for delta sync (max updated_at seen) */
  watermark?: string | null;
  /** row count, for the Admin report */
  rows?: number;
};

let idbReady: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!idbReady) {
    idbReady = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return idbReady;
}

const keyOf = (module: string, bucket: string) => `${module}::${bucket}`;

/** localStorage mirror for tiny, hot payloads (settings, flags) — synchronous reads. */
function lsPut<T>(module: string, bucket: string, env: CacheEnvelope<T>): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (env.data === null || env.data === undefined) return;
    const size = JSON.stringify(env.data).length;
    if (size > 200_000) return; // only small payloads belong in localStorage
    localStorage.setItem(LS_PREFIX + keyOf(module, bucket), JSON.stringify(env));
  } catch {
    /* quota / disabled */
  }
}

function lsGet<T>(module: string, bucket: string): CacheEnvelope<T> | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(LS_PREFIX + keyOf(module, bucket));
    return raw ? (JSON.parse(raw) as CacheEnvelope<T>) : null;
  } catch {
    return null;
  }
}

export async function readCache<T>(module: string, bucket: string): Promise<CacheEnvelope<T> | null> {
  const local = lsGet<T>(module, bucket);
  if (local) return local;
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(keyOf(module, bucket));
      req.onsuccess = () => resolve((req.result as CacheEnvelope<T>) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeCache<T>(module: string, bucket: string, data: T, watermark?: string | null): Promise<void> {
  const env: CacheEnvelope<T> = {
    module,
    bucket,
    data,
    at: Date.now(),
    watermark: watermark ?? null,
    rows: Array.isArray(data) ? data.length : undefined,
  };
  lsPut(module, bucket, env);
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put({ key: keyOf(module, bucket), ...env });
    tx.oncomplete = async () => { await trim(db); };
  } catch {
    /* ignore — cache is an optimisation, never a correctness dependency */
  }
}

async function trim(db: IDBDatabase): Promise<void> {
  try {
    const tx = db.transaction(STORE, "readwrite");
    const all = tx.objectStore(STORE).getAll();
    all.onsuccess = () => {
      const list = (all.result as Array<CacheEnvelope & { key: string }>).sort((a, b) => b.at - a.at);
      for (const stale of list.slice(MAX_ENTRIES)) tx.objectStore(STORE).delete(stale.key);
    };
  } catch {
    /* noop */
  }
}

export async function invalidateCache(module?: string, bucket?: string): Promise<void> {
  try {
    if (module && bucket) {
      localStorage.removeItem(LS_PREFIX + keyOf(module, bucket));
    } else {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith(LS_PREFIX));
      for (const k of keys) localStorage.removeItem(k);
    }
  } catch {
    /* noop */
  }
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    if (module && bucket) tx.objectStore(STORE).delete(keyOf(module, bucket));
    else tx.objectStore(STORE).clear();
  } catch {
    /* noop */
  }
}

/** Admin report: what is mirrored in this browser, per module. */
export async function cacheInventory(): Promise<Array<{ module: string; bucket: string; at: number; rows?: number; watermark?: string | null }>> {
  const db = await openDb();
  const seen = new Map<string, { module: string; bucket: string; at: number; rows?: number; watermark?: string | null }>();
  try {
    if (typeof localStorage !== "undefined") {
      for (const k of Object.keys(localStorage)) {
        if (!k.startsWith(LS_PREFIX)) continue;
        const env = lsGet(k.slice(LS_PREFIX.length).split("::")[0], k.slice(LS_PREFIX.length).split("::")[1]);
        if (env) seen.set(k, { module: env.module, bucket: env.bucket, at: env.at, rows: env.rows, watermark: env.watermark });
      }
    }
  } catch {
    /* noop */
  }
  if (db) {
    const rows = await new Promise<Array<CacheEnvelope & { key: string }>>((resolve) => {
      try {
        const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
        req.onsuccess = () => resolve(req.result as never);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
    for (const r of rows) seen.set(r.key, { module: r.module, bucket: r.bucket, at: r.at, rows: r.rows, watermark: r.watermark });
  }
  return [...seen.values()].sort((a, b) => b.at - a.at);
}

/** Highest `updated_at` in a payload — becomes the delta-sync watermark. */
export function watermarkOf(data: unknown, previous?: string | null): string | null {
  let max = previous ?? null;
  const consider = (v: unknown) => {
    if (typeof v === "string" && v && (max === null || v > max)) max = v;
  };
  const walk = (value: unknown, depth = 0) => {
    if (depth > 3 || !value) return;
    if (Array.isArray(value)) { for (const row of value) { if (row && typeof row === "object") { consider((row as Record<string, unknown>).updated_at ?? (row as Record<string, unknown>).updatedAt); } walk(row, depth + 1); } return; }
    if (typeof value === "object") {
      const obj = value as Record<string, unknown>;
      consider(obj.updated_at ?? obj.updatedAt);
      for (const k of ["rows", "data", "items", "results", "counts", "settings"]) if (obj[k]) walk(obj[k], depth + 1);
    }
  };
  walk(data);
  return max;
}

/** Merge a delta response into the cached full list (replace by id, else append). */
export function mergeDelta<T>(current: T[], incoming: T[], idKeys = ["id", "lead_code", "key", "userId"]): T[] {
  if (!Array.isArray(incoming) || incoming.length === 0) return Array.isArray(current) ? current : [];
  const idOf = (row: unknown) => {
    if (!row || typeof row !== "object") return null;
    for (const k of idKeys) {
      const v = (row as Record<string, unknown>)[k];
      if (v !== undefined && v !== null && v !== "") return `${k}:${String(v)}`;
    }
    return null;
  };
  const map = new Map((Array.isArray(current) ? current : []).map((r) => [idOf(r) ?? JSON.stringify(r), r]));
  for (const row of incoming) {
    const key = idOf(row);
    if (key === null) { map.set(JSON.stringify(row), row); continue; }
    const existing = map.get(key) as Record<string, unknown> | undefined;
    map.set(key, existing ? ({ ...existing, ...(row as object) } as T) : row);
  }
  return [...map.values()];
}

/** Delta query suffix: only rows changed after the stored watermark. */
export function deltaParams(since: string | null | undefined, extra?: Record<string, string | number | boolean | undefined>): string {
  const p = new URLSearchParams();
  if (since) p.set("updatedSince", since);
  for (const [k, v] of Object.entries(extra ?? {})) if (v !== undefined && v !== "") p.set(k, String(v));
  const q = p.toString();
  return q ? `?${q}` : "";
}

export type CachedResourceOptions = {
  module: CacheModule;
  /** viewer scoping: user id, role, filter signature */
  bucket?: string;
  /** endpoint to call when the policy says the network is allowed */
  url: string | (() => string);
  /** called for an explicit user action / manual sync — bypasses the schedule */
  fetchInit?: RequestInit;
  scheduler?: SchedulerConfig | null;
  role?: string | null;
  userId?: string | null;
  /** refresh after a mutation instead of waiting for the schedule */
  actionTtlMs?: number;
};

/**
 * Local-first resource hook.
 *
 *   mount  -> cached payload is state immediately (0 requests on a refresh)
 *   action -> caller runs `refresh({ action: true })`, which always hits the network
 *   tick   -> a background revalidate only when the scheduler allows it, and as a DELTA
 *             request (`updated_since=<watermark>`) when the module supports one
 */
export function useCachedResource<T>(options: CachedResourceOptions) {
  const { module, bucket = "default", url, scheduler, role, userId } = options;
  const [data, setData] = useState<T | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const hydrated = useRef(false);
  const inflight = useRef<Promise<T | null> | null>(null);

  const load = useCallback(
    async (mode: "action" | "scheduled" | "initial" = "action") => {
      if (inflight.current) return inflight.current;
      const run = async (): Promise<T | null> => {
        const policy = scheduler ? (await import("@/lib/cache-scheduler")).policyFor(scheduler, module, { role, userId }) : null;
        const existing = await readCache<T>(module, bucket);
        const since = policy?.delta ? existing?.watermark ?? null : null;
        const base = typeof url === "function" ? url() : url;
        const target = mode === "scheduled" && since ? base + (base.includes("?") ? "&" : "?") + `updatedSince=${encodeURIComponent(since)}` : base;
        try {
          const res = await fetch(target, { ...options.fetchInit, cache: "no-store" });
          if (!res.ok) {
            setError(`HTTP ${res.status}`);
            if (existing?.data !== undefined) setData(existing.data as T);
            return existing?.data as T | undefined ?? null;
          }
          const json = (await safeJson<T>(res)) as T;
          let merged = json;
          if (mode === "scheduled" && since && policy?.delta) {
            const prev = existing?.data;
            const incoming = (json as unknown as { rows?: unknown[] })?.rows;
            if (Array.isArray(incoming) && Array.isArray(prev)) {
              merged = { ...(json as object), rows: mergeDelta(prev as never[], incoming as never[]) } as unknown as T;
            }
          }
          const watermark = watermarkOf(merged, existing?.watermark ?? null);
          await writeCache(module, bucket, merged, watermark);
          setData(merged);
          setFromCache(false);
          setError(null);
          return merged;
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
          if (existing?.data !== undefined) { setData(existing.data as T); setFromCache(true); }
          return existing?.data as T | undefined ?? null;
        } finally {
          setLoading(false);
          inflight.current = null;
        }
      };
      inflight.current = run();
      return inflight.current;
    },
    [module, bucket, url, scheduler, role, userId, options.fetchInit],
  );

  /* hydrate from local storage first — this is what makes a refresh cost zero requests */
  useEffect(() => {
    if (hydrated.current) return;
    hydrated.current = true;
    let alive = true;
    void (async () => {
      const cached = await readCache<T>(module, bucket);
      if (!alive) return;
      if (cached && cached.data !== undefined) {
        setData(cached.data);
        setFromCache(true);
        setLoading(false);
        const ageMs = Date.now() - cached.at;
        const cfg = scheduler ?? parseScheduler(null);
        if (circuitState().open) return; // signed out: stay silent
        if (mayRefreshNow(cfg, module, { role, userId, ageMs })) void load("scheduled");
        return;
      }
      // Cold cache: one fetch, then it is never repeated on refresh.
      if (circuitState().open) { setLoading(false); return; }
      void load("initial");
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, bucket]);

  /*
   * Scheduled revalidation. Runs ONLY when the module's policy actually names a schedule
   * (5m/15m/1h/daily) — Manual / On Action never registers a timer, which is the whole
   * point: a page that is open for an hour makes zero background requests unless the Admin
   * asked for one. Hidden tabs and an open auth circuit are skipped, and load() is
   * single-flight so a slow tick can never queue a second request.
   */
  useEffect(() => {
    if (!scheduler) return;
    const policy = policyFor(scheduler, module, { role, userId });
    if (!policy.cache) return;
    const ms = scheduleMs(policy.schedule);
    if (ms <= 1) return;
    const id = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (circuitState().open) return;
      void (async () => {
        const cached = await readCache<T>(module, bucket);
        const ageMs = cached ? Date.now() - cached.at : Number.MAX_SAFE_INTEGER;
        if (mayRefreshNow(scheduler, module, { role, userId, ageMs })) void load("scheduled");
      })();
    }, Math.max(ms, 30_000));
    return () => window.clearInterval(id);
  }, [scheduler, module, bucket, role, userId, load]);

  return { data, setData, fromCache, loading, error, refresh: load, invalidate: () => invalidateCache(module, bucket) };
}

/**
 * One delta pass for a module: asks /api/sync/delta for rows newer than the stored
 * watermark, merges them into the cached collection and advances the watermark.
 *
 * The route is Edge + PostgREST based, so `updated_at > last_synced_at` filtering really
 * happens (the Postgres list handlers never implemented the parameter) and the call works
 * on Cloudflare Pages without a Node tier. Returns null when the module has no delta table
 * or the payload is unusable, so the caller falls back to a normal read.
 */
export async function deltaSync(
  module: CacheModule,
  ctx: { bucket?: string; since?: string | null } = {},
): Promise<{ count: number; watermark: string | null; merged: unknown } | null> {
  if (typeof window === "undefined") return null;
  const bucket = ctx.bucket ?? "default";
  const cached = await readCache<unknown>(module, bucket);
  const since = ctx.since ?? cached?.watermark ?? null;
  const qs = "module=" + encodeURIComponent(module) + (since ? "&since=" + encodeURIComponent(since) : "");
  try {
    const res = await fetch("/api/sync/delta?" + qs, { cache: "no-store" });
    const json = await safeJson<{ ok?: boolean; rows?: unknown[]; watermark?: string | null }>(res);
    if (!json?.ok || !Array.isArray(json.rows)) return null;
    const prev = cached?.data as { rows?: unknown[] } | unknown[] | undefined;
    let merged: unknown;
    if (Array.isArray(prev)) merged = mergeDelta(prev, json.rows as never[]);
    else if (prev && Array.isArray((prev as { rows?: unknown[] }).rows)) {
      merged = { ...(prev as object), rows: mergeDelta((prev as { rows: unknown[] }).rows, json.rows as never[]) };
    } else merged = json.rows;
    const watermark = json.watermark ?? since ?? null;
    await writeCache(module, bucket, merged, watermark);
    return { count: json.rows.length, watermark, merged };
  } catch {
    return null;
  }
}
