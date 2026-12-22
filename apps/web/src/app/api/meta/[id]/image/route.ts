import { load, loadImage, MIME } from '@/server/meta';

/** GET /api/meta/:id/image -> the coin's picture, served as a plain image that browsers cannot run as a page. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meta = await load(id);
  const bytes = meta?.image ? await loadImage(id, meta.image) : null;
  if (!meta?.image || !bytes) return new Response('not found', { status: 404 });
  return new Response(bytes as BodyInit, {
    headers: {
      'Content-Type': MIME[meta.image]!,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Access-Control-Allow-Origin': '*',
    },
  });
}
