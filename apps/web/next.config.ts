import type { NextConfig } from 'next';
import { join } from 'node:path';

const nextConfig: NextConfig = {
  // packages/shared is plain TypeScript source; Next compiles it with the app.
  transpilePackages: ['@krakink/shared'],
  // npm workspaces hoist node_modules to apps/krakink, so that folder is the monorepo root.
  turbopack: { root: join(import.meta.dirname, '..', '..') },
  // Dev only: lets a phone on the same Wi-Fi load the dev scripts (Next 16 blocks other hostnames by default).
  allowedDevOrigins: ['192.168.*.*', '10.*.*.*'],
  // The browser only talks to this origin: indexer API under /idx, chain RPC under /rpc and /rpc-ink.
  // Those are route handlers (src/app/idx, src/app/rpc, src/app/rpc-ink), not rewrites, so they can filter what
  // passes: named indexer routes only, allowed JSON-RPC methods only, rate limited. Upstreams: src/server/rpc.ts.
};

export default nextConfig;
