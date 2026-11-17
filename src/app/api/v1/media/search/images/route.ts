import { handleSearchRequest } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Search the image catalogue (spec §5.7.D). The first page fails over across upstreams, and
 * a continuation `cursor` is bound to the upstream that produced the page.
 *
 * @returns `200 {data: {items, total, hasMore, nextCursor, attribution}}`.
 */
export async function POST(request: Request): Promise<Response> {
  return handleSearchRequest(request, 'images');
}
