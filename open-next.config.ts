/**
 * @opennextjs/cloudflare target — the zero-Vercel Cloudflare deployment.
 *
 * Why this exists: `@cloudflare/next-on-pages` (archived, built for Next 13/14) can only
 * run routes on the V8 Edge runtime, and `pg` needs a TCP socket. That is what forced the
 * /api/internal/** Node workers to be parked and reached over INTERNAL_ORIGIN.
 *
 * On Workers with `nodejs_compat` + Hyperdrive, Next.js runs on its normal Node runtime:
 * the Postgres routes (including the parked /api/internal/** workers) execute directly on
 * Cloudflare, there is no second deployment, and INTERNAL_ORIGIN is not used at all.
 *
 *   npm i -D @opennextjs/cloudflare wrangler
 *   npx opennextjs-cloudflare build && npx wrangler deploy
 *
 * src/db/index.ts picks the Hyperdrive connection string up when the HYPERDRIVE binding is
 * present, so no application code changes are required.
 */
// Typed as a plain object so this file compiles before the optional dependency is added.
// Once installed, annotate it: import { type OpenNextConfig } from "@opennextjs/cloudflare";
const config = {
  default: {
    platform: { name: "cloudflare" },
    // 5 million CPU instructions per request is the Workers default; the aggregate
    // reporting endpoints are the only thing that comes close.
    memoryLimit: 1024,
    minWebCompatible: true,
  },
  apps: {},
  workflows: {},
};

export default config;
