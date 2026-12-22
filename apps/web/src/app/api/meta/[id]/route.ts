import { load, publicOrigin } from '@/server/meta';

/** GET /api/meta/:id -> the coin's metadata as JSON, with the picture as a URL. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const meta = await load(id);
  if (!meta) return Response.json({ error: 'not found' }, { status: 404 });
  const origin = publicOrigin(request) ?? new URL(request.url).origin;
  return Response.json(
    {
      name: meta.name,
      symbol: meta.symbol,
      description: meta.description,
      image: meta.image ? `${origin}/api/meta/${id}/image` : null,
      website: meta.website,
      x: meta.x,
      telegram: meta.telegram,
    },
    // Content-addressed, so it never changes.
    { headers: { 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' } },
  );
}
