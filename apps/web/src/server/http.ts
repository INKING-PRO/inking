// Server code only: small helpers for route handlers (caller address, rate limits, capped request bodies).

/**
 * The caller's address as our nginx saw it. nginx sets X-Real-IP itself (proxy_set_header X-Real-IP $remote_addr),
 * so a client cannot choose it; X-Forwarded-For can carry anything the client sent and is never read.
 * Without the header (local dev, or a proxy that does not set it) every caller shares one bucket.
 */
export function clientIp(request: Request): string {
  return request.headers.get('x-real-ip')?.trim() || 'shared';
}

/**
 * In-memory fixed-window limiter: at most `max` units per key per window. Entries stay in window order, so expired
 * ones are dropped from the front; past `maxKeys` the oldest windows go too, never everyone's at once.
 */
export function rateLimiter({ max, windowMs, maxKeys = 10_000 }: { max: number; windowMs: number; maxKeys?: number }) {
  const hits = new Map<string, { start: number; n: number }>();
  return (key: string, weight = 1): boolean => {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || now - h.start >= windowMs) {
      hits.delete(key);
      h = { start: now, n: 0 };
      hits.set(key, h);
      for (const [k, v] of hits) {
        if (k === key || (hits.size <= maxKeys && now - v.start < windowMs)) break;
        hits.delete(k);
      }
    }
    h.n += weight;
    return h.n <= max;
  };
}

/**
 * The request body, or null once it passes `max` bytes. Counted while reading, so a missing or false
 * Content-Length cannot get round the limit.
 */
export async function readBody(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
