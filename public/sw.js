/*
 * Auto Growth Systems — Service Worker.
 *
 * Strategy (deliberately conservative — this is a live CRM):
 *   • GET /api/*            → NEVER cached (network-only). Stale lead data,
 *                             call notes or settings must never be served, and
 *                             mutations (POST/PATCH/DELETE) are not touched at all.
 *   • Page navigations      → network-first, falling back to the cached shell
 *                             only when the device is offline.
 *   • Static assets (/_next/static, icons, manifest, fonts, images)
 *                           → cache-first with a background refresh.
 *   • Everything else       → network, no cache.
 *
 * Updates: the worker calls skipWaiting() on SKIP_WAITING and clients reload at
 * most ONCE per controller change (guarded in the registration component), so
 * there is no reload loop.
 */

const VERSION = "ags-pwa-v3";
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;

/** Minimal app shell + offline page. Everything else is learned at runtime. */
const PRECACHE = ["/", "/offline", "/manifest.json", "/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png"];

/** Requests that must always hit the network. */
function isApi(pathname) {
  return pathname.startsWith("/api/");
}

/** Requests that can be served from the asset cache. */
function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/manifest.json" ||
    url.pathname === "/favicon.ico" ||
    /\.(?:css|js|woff2?|ttf|otf|png|jpe?g|gif|svg|webp|ico)$/i.test(url.pathname)
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(SHELL_CACHE);
        // addAll fails the whole install if ONE entry fails — add individually.
        await Promise.all(
          PRECACHE.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch(() => undefined),
          ),
        );
      } catch (e) {
        /* precache is best-effort */
      }
      // Do NOT auto-skip: the client shows an update and sends SKIP_WAITING.
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)),
        );
      } catch (e) {
        /* ignore */
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SKIP_WAITING") self.skipWaiting();
  if (data.type === "GET_VERSION" && event.source) {
    event.source.postMessage({ type: "VERSION", version: VERSION });
  }
});

/** Network-first with a cached fallback (used for navigations). */
async function networkFirst(request, fallbackUrl) {
  try {
    const fresh = await fetch(request);
    // Only cache successful, basic (same-origin) HTML responses.
    if (fresh && fresh.ok && fresh.type === "basic") {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(request, fresh.clone()).catch(() => undefined);
    }
    return fresh;
  } catch (e) {
    const cache = await caches.open(SHELL_CACHE);
    const cached = (await cache.match(request)) || (fallbackUrl ? await cache.match(fallbackUrl) : undefined);
    if (cached) return cached;
    return new Response(
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline — AGS CRM</title><body style="font-family:system-ui;padding:24px;color:#0f172a"><h1 style="font-size:18px">You are offline</h1><p style="font-size:14px;color:#475569">AGS CRM needs a connection to load live leads and notes. Reconnect and try again.</p></body>`,
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

/** Cache-first with a background refresh (used for static assets). */
async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) {
    // Refresh in the background — never blocks the response.
    fetch(request)
      .then((res) => {
        if (res && res.ok && res.type === "basic") cache.put(request, res.clone()).catch(() => undefined);
      })
      .catch(() => undefined);
    return cached;
  }
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok && fresh.type === "basic") cache.put(request, fresh.clone()).catch(() => undefined);
    return fresh;
  } catch (e) {
    return new Response("", { status: 504, statusText: "Offline" });
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return; // mutations always go straight to the network

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }
  if (url.origin !== self.location.origin) return; // never proxy third-party hosts

  // 1) Live CRM / DB endpoints: network only. No cache read, no cache write.
  if (isApi(url.pathname)) return;

  // 2) Page navigations: network-first, cached shell as the offline fallback.
  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "/"));
    return;
  }

  // 3) Static assets: cache-first.
  if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // 4) Anything else: plain network fetch (no offline fallback).
});
