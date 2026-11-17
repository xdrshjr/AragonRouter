import { handleSearchRequest } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Search the sound-effect catalogue (spec §5.7.D). Same contract as the image search.
 *
 * @returns `200 {data: {items, total, hasMore, nextCursor, attribution}}`.
 */
export async function POST(request: Request): Promise<Response> {
  return handleSearchRequest(request, 'sounds');
}
