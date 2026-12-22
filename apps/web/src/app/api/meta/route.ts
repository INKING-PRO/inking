import { clientIp, readBody } from '@/server/http';
import { allowUpload, idOf, link, MAX_IMAGE, publicOrigin, QuotaError, save, sniff, text, type Meta } from '@/server/meta';

/**
 * POST /api/meta (multipart form): name, symbol, description, website, x, telegram, image (optional file).
 * Returns { id, uri }. The uri goes into launchToken's metadataURI.
 */
export async function POST(request: Request) {
  // The uri is written on-chain for good, so production refuses to guess it from the request's Host.
  const origin = publicOrigin(request);
  if (!origin) return Response.json({ error: 'Uploads are switched off: this server has no INKING_PUBLIC_URL set.' }, { status: 500 });

  if (!allowUpload(clientIp(request))) return Response.json({ error: 'Too many uploads. Try again in a few minutes.' }, { status: 429 });

  // Hard cap while reading, whatever Content-Length says (or does not say).
  const bytes = await readBody(request, MAX_IMAGE + 64 * 1024);
  if (!bytes) return Response.json({ error: 'The picture is over 2 MB.' }, { status: 413 });

  let form: FormData;
  try {
    form = await new Response(bytes as BodyInit, { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } }).formData();
  } catch {
    return Response.json({ error: 'Send the form as multipart/form-data.' }, { status: 400 });
  }

  const name = text(form.get('name'), 32);
  const symbol = text(form.get('symbol'), 12).toUpperCase();
  if (!name || !/^[A-Z0-9]{1,12}$/.test(symbol)) return Response.json({ error: 'A name and a ticker (A–Z, 0–9) are needed.' }, { status: 400 });

  let image: Uint8Array | null = null;
  let ext: string | null = null;
  const file = form.get('image');
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_IMAGE) return Response.json({ error: 'The picture is over 2 MB.' }, { status: 413 });
    image = new Uint8Array(await file.arrayBuffer());
    ext = sniff(image);
    if (!ext) return Response.json({ error: 'Use a PNG, JPG, WebP or GIF picture.' }, { status: 415 });
  }

  const body = {
    name,
    symbol,
    description: text(form.get('description'), 500),
    image: ext,
    website: link(form.get('website')),
    x: link(form.get('x')),
    telegram: link(form.get('telegram')),
  };
  const id = idOf(body, image);
  const meta: Meta = { ...body, createdAt: Math.floor(Date.now() / 1000) };
  try {
    await save(id, meta, image);
  } catch (e) {
    if (e instanceof QuotaError) return Response.json({ error: 'Picture storage is full right now. Try again later.' }, { status: 507 });
    throw e;
  }

  return Response.json({ id, uri: `${origin}/api/meta/${id}` }, { status: 201 });
}
