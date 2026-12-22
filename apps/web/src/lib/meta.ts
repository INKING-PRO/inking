/**
 * Coin metadata on our own server (/api/meta). The chain only stores its URL (metadataURI);
 * screens show the picture, description and links by reading it back here.
 * Only our own metadata is fetched: any other URL in metadataURI is left alone.
 */

type MetaJson = { name: string; symbol: string; description: string; image: string | null; website: string | null; x: string | null; telegram: string | null };

const META_RE = /\/api\/meta\/([0-9a-f]{32})(?:[?#].*)?$/;
const cache = new Map<string, Promise<MetaJson | null>>();

export const metaId = (uri: string | undefined) => (uri ? META_RE.exec(uri)?.[1] : undefined);

function fetchMeta(id: string): Promise<MetaJson | null> {
  let p = cache.get(id);
  if (!p) {
    p = fetch(`/api/meta/${id}`)
      .then((r) => (r.ok ? (r.json() as Promise<MetaJson>) : null))
      .catch(() => null);
    cache.set(id, p);
  }
  return p;
}

type WithMeta = { metadataUri?: string; image?: string; description?: string; website?: string; x?: string; telegram?: string };

/** Fills image, description and links on every object in `data` that carries one of our metadata URLs. */
export async function enrich<T>(data: T): Promise<T> {
  const found: WithMeta[] = [];
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || depth > 4) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as WithMeta & Record<string, unknown>;
    if (typeof o.metadataUri === 'string' && metaId(o.metadataUri)) found.push(o);
    for (const k of Object.keys(o)) if (o[k] && typeof o[k] === 'object') walk(o[k], depth + 1);
  };
  walk(data, 0);
  await Promise.all(
    found.map(async (o) => {
      const id = metaId(o.metadataUri)!;
      const m = await fetchMeta(id);
      if (!m) return;
      if (m.image) o.image = `/api/meta/${id}/image`;
      if (m.description) o.description = m.description;
      if (m.website) o.website = m.website;
      if (m.x) o.x = m.x;
      if (m.telegram) o.telegram = m.telegram;
    }),
  );
  return data;
}

/** Uploads the launch form's picture and text; returns the URL to put on-chain. */
export async function uploadMeta(f: { name: string; symbol: string; description: string; website: string; x: string; telegram: string; image?: File }): Promise<string> {
  const fd = new FormData();
  fd.set('name', f.name);
  fd.set('symbol', f.symbol);
  fd.set('description', f.description);
  fd.set('website', f.website);
  fd.set('x', f.x);
  fd.set('telegram', f.telegram);
  if (f.image) fd.set('image', f.image);
  const r = await fetch('/api/meta', { method: 'POST', body: fd });
  const j = (await r.json().catch(() => ({}))) as { uri?: string; error?: string };
  if (!r.ok || !j.uri) throw new Error(j.error ?? `upload failed (${r.status})`);
  return j.uri;
}
