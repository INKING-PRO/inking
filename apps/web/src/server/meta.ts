// Server code only: imported by the /api/meta route handlers, never by a client component.
import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { rateLimiter } from './http';

/**
 * Coin metadata: picture, description and links, stored on our own server before launch.
 * The launch transaction then carries the metadata URL on-chain (metadataURI).
 * Files are content-addressed: the id is a hash of what was uploaded, so the same upload gives the same id.
 */

// Chosen at run time (INKING_META_DIR), so every path built from it carries /*turbopackIgnore*/: the build must not
// try to trace this folder (it would pull the whole project into the server output).
export const META_DIR = process.env.INKING_META_DIR || join(/*turbopackIgnore: true*/ process.cwd(), 'data', 'meta');
export const MAX_IMAGE = 2 * 1024 * 1024;
export const ID_RE = /^[0-9a-f]{32}$/;
/** Total disk space data/meta may use (INKING_META_QUOTA_MB, default 2 GB); uploads past it are refused. */
export const META_QUOTA = Number(process.env.INKING_META_QUOTA_MB || 2048) * 1024 * 1024;

/**
 * Origin written into metadata URIs. They go on-chain for good, so production must name it (INKING_PUBLIC_URL)
 * and gets null without it; development falls back to the request's own origin.
 */
export function publicOrigin(request: Request): string | null {
  const set = process.env.INKING_PUBLIC_URL?.trim().replace(/\/+$/, '');
  if (set) return set;
  return process.env.NODE_ENV === 'production' ? null : new URL(request.url).origin;
}

export type Meta = {
  name: string;
  symbol: string;
  description: string;
  image: string | null; // "png" | "jpg" | "webp" | "gif" when there is one
  website: string | null;
  x: string | null;
  telegram: string | null;
  createdAt: number;
};

export const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** Image type from its first bytes, never from the file name or the browser's claim. SVG is refused (it can carry script). */
export function sniff(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'webp';
  return null;
}

/** A plain one-line text field, trimmed, control characters removed. */
export function text(v: FormDataEntryValue | null, max: number): string {
  if (typeof v !== 'string') return '';
  return v
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .trim()
    .slice(0, max);
}

/** Only http(s) links, at most 200 characters; anything else is dropped. */
export function link(v: FormDataEntryValue | null): string | null {
  const s = text(v, 200);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function idOf(meta: Omit<Meta, 'createdAt'>, image: Uint8Array | null): string {
  const h = createHash('sha256');
  h.update(JSON.stringify(meta));
  if (image) h.update(image);
  return h.digest('hex').slice(0, 32);
}

async function writeAtomic(path: string, data: string | Uint8Array) {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export class QuotaError extends Error {}

/** Bytes in META_DIR: counted from disk at most every 10 minutes, kept up to date by save() in between. */
let used: { bytes: number; at: number } | null = null;
async function usedBytes(): Promise<number> {
  if (used && Date.now() - used.at < 600_000) return used.bytes;
  let bytes = 0;
  try {
    for (const f of await readdir(/*turbopackIgnore: true*/ META_DIR, { withFileTypes: true })) if (f.isFile()) bytes += (await stat(join(/*turbopackIgnore: true*/ META_DIR, f.name))).size;
  } catch {
    // no folder yet
  }
  used = { bytes, at: Date.now() };
  return bytes;
}

/** Writes an upload. Throws QuotaError when it would take data/meta past META_QUOTA. */
export async function save(id: string, meta: Meta, image: Uint8Array | null) {
  const file = join(/*turbopackIgnore: true*/ META_DIR, `${id}.json`);
  // Content-addressed: the same id was already stored (the picture is written before its JSON), nothing to add.
  if (await access(file).then(() => true, () => false)) return;
  const json = JSON.stringify(meta);
  const size = Buffer.byteLength(json) + (image?.byteLength ?? 0);
  if ((await usedBytes()) + size > META_QUOTA) throw new QuotaError('metadata storage is full');
  await mkdir(/*turbopackIgnore: true*/ META_DIR, { recursive: true });
  if (image && meta.image) await writeAtomic(join(/*turbopackIgnore: true*/ META_DIR, `${id}.${meta.image}`), image);
  await writeAtomic(file, json);
  if (used) used.bytes += size;
}

export async function load(id: string): Promise<Meta | null> {
  if (!ID_RE.test(id)) return null;
  try {
    return JSON.parse(await readFile(join(/*turbopackIgnore: true*/ META_DIR, `${id}.json`), 'utf8')) as Meta;
  } catch {
    return null;
  }
}

export async function loadImage(id: string, ext: string): Promise<Uint8Array | null> {
  if (!ID_RE.test(id) || !MIME[ext]) return null;
  try {
    return new Uint8Array(await readFile(join(/*turbopackIgnore: true*/ META_DIR, `${id}.${ext}`)));
  } catch {
    return null;
  }
}

/** At most 12 uploads per address per 10 minutes, kept in memory (old entries are evicted, never all at once). */
const uploads = rateLimiter({ max: 12, windowMs: 600_000, maxKeys: 5_000 });
export function allowUpload(ip: string): boolean {
  return uploads(ip);
}
