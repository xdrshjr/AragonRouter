import { downloadResponse } from '@/lib/agent/http';
import { withGraphMember } from '@/lib/agent/graph/api';
import { exportOne } from '@/lib/agent/graph/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * The graph as one JSON attachment (spec GW §6.1).
 *
 * `downloadResponse` already sets `no-store` and the attachment disposition, which is the same
 * contract the gene and memory exports use - one download shape across the whole console.
 */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withGraphMember(request, (incoming, auth) => {
    const { filename, content } = exportOne({ userId: auth.user.id, isAdmin: auth.user.role === 'admin' }, id);
    return downloadResponse(content, filename, 'application/json; charset=utf-8');
  });
}
