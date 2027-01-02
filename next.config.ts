import type { NextConfig } from "next";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";

/**
 * Module resolution + Cloudflare Pages runtime gating.
 * ---------------------------------------------------------------------------
 * Two independent failure modes are handled here, both of which only appear
 * inside a third-party builder (`vercel build`, run by `@cloudflare/next-on-pages`)
 * and never in a local `npm run build`.
 *
 * A. `Module not found: Can't resolve '@/db' | '@/db/schema' | '@/lib/api' …`
 *    Next 16 defaults to Turbopack, and Turbopack compiles ONLY files inside its
 *    *canonical* workspace root — it is inferred from the nearest lockfile, and the
 *    builder relocates/symlinks the checkout, so `./src/*` from tsconfig.json lands
 *    "outside the root" and every `@/` import dies at once (745 of them).
 *    Fix, in depth order:
 *      1. `turbopack.root` — resolved to the REALPATH of the directory holding this
 *         file (not `__dirname`, and not the logical cwd, which differs from the
 *         canonical path when the build runs through a symlink).
 *      2. `turbopack.resolveAlias` — `@` + `@/*` and bare AND wildcard keys for every
 *         imported group, so Turbopack never has to parse tsconfig.json.
 *      3. `webpack.resolveAlias` — the same mapping for the webpack path
 *         (`npm run build` → `next build --webpack`).
 *      4. tsconfig.json `paths` — untouched, still used by `tsc --noEmit`, editors
 *         and Next's own resolution.
 *
 * B. "The following routes were not configured to run with the Edge Runtime"
 *    The Postgres implementations under `src/app/api/internal/**` MUST stay on the
 *    Node runtime (`pg` needs a TCP socket, which no Edge isolate has). Cloudflare
 *    Pages cannot host them at all, so they are excluded from a Pages build by file
 *    NAME instead of by directory: they are `route.worker.ts`, an extension that is
 *    only registered in `pageExtensions` when the builder is NOT Cloudflare Pages.
 *    The URL is unchanged (`/api/internal/pg/health` etc. — Next derives the route
 *    from the folder, not the suffix), so the Edge proxies keep working; on Pages
 *    they resolve through `INTERNAL_ORIGIN`, which must point at the Node deployment
 *    of this same codebase (Vercel). See README "Cloudflare Pages — Edge runtime contract".
 *
 * NOTE on the `webpack` key: on Next 16 a plain `next build` FAILS outright if a
 * custom webpack config exists while Turbopack is the default bundler. That would
 * break `vercel build`/next-on-pages, so the key is only attached when the build was
 * explicitly started with webpack (`NEXT_BUILD_WITH_WEBPACK=1`, set by npm run build).
 */

const isCloudflarePages =
  Boolean(String(process.env.CF_PAGES ?? "").trim()) ||
  Boolean(String(process.env.NEXT_ON_PAGES ?? "").trim()) ||
  Boolean(String(process.env.VERCEL_ENV ?? "").trim() === "cloudflare");

const forceWebpack = process.env.NEXT_BUILD_WITH_WEBPACK === "1";

/** Absolute, canonical project root — the directory that holds both package.json and src/. */
function projectRoot(): string {
  const candidates: string[] = [];
  try {
    candidates.push(realpathSync(process.cwd()));
  } catch {
    candidates.push(process.cwd());
  }
  if (typeof __dirname === "string") {
    try {
      candidates.push(realpathSync(__dirname));
    } catch {
      candidates.push(__dirname);
    }
  }
  for (const dir of candidates) {
    const abs = path.resolve(dir);
    if (existsSync(path.join(abs, "package.json")) && existsSync(path.join(abs, "src", "db", "index.ts"))) {
      return abs;
    }
  }
  try {
    return realpathSync(process.cwd());
  } catch {
    return path.resolve(process.cwd());
  }
}

const root = projectRoot();

/** Groups actually imported anywhere under src/ (verified by scripts/verify-imports.mjs). */
const ALIAS_GROUPS = ["app", "components", "db", "lib", "types", "utils"] as const;

/**
 * Relative specifiers are resolved against `turbopack.root`, which keeps the value
 * portable; webpack needs absolute ones. `@/x` maps to `<root>/src/x`, and `@/x` and
 * `@/x/*` are both declared because a bare Turbopack key matches exact specifiers only
 * while a bare webpack key is a path prefix — the two bundlers are not symmetric.
 */
const resolveAlias: Record<string, string> = {
  "@": "./src",
  "@/*": "./src/*",
};
const webpackAlias: Record<string, string> = {
  "@": path.join(root, "src"),
};
for (const group of ALIAS_GROUPS) {
  resolveAlias[`@/${group}`] = `./src/${group}`;
  resolveAlias[`@/${group}/*`] = `./src/${group}/*`;
  webpackAlias[`@/${group}`] = path.join(root, "src", group);
}

const nextConfig: NextConfig = {
  // Route exclusion for a Cloudflare Pages build is deliberately NOT done through pageExtensions:
  // Next then still emits half-registered server artifacts for the excluded files, which makes Vercel's
  // tracer fail with ENOENT on *_client-reference-manifest.js. scripts/cloudflare-build.mjs parks
  // src/app/api/internal outside src/app for the duration of a CF_PAGES build instead, so the
  // Node-only routes do not exist in the Pages bundle at all and nothing dangling is recorded.

  turbopack: {
    root,
    resolveAlias,
  },
  ...(forceWebpack
    ? {
        webpack: (config: {
          resolve?: { alias?: Record<string, string> };
          devtool?: unknown;
        }) => {
          config.resolve = config.resolve ?? {};
          config.resolve.alias = { ...(config.resolve.alias ?? {}), ...webpackAlias };
          /*
           * Server source maps were HALF of the Pages Functions payload: every emitted
           * .func directory carried an index.js.map roughly the size of its index.js
           * (188 MiB total, ~94 MiB of which was maps). next-on-pages counts the whole
           * directory against the 25 MiB limit, so they are disabled for the build that
           * feeds a Pages/Workers deployment. Stack traces keep function names because
           * Next still ships unminified-but-mapless server output; and this only applies
           * when the webpack path is explicitly selected (NEXT_BUILD_WITH_WEBPACK=1), so
           * nobody silently loses debugging in another bundler run.
           */
          config.devtool = false;
          return config as never;
        },
      }
    : {}),
};

export default nextConfig;
