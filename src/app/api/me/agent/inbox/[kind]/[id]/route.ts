import { ok } from '@/lib/api-helpers';
import { loadAgentConfig } from '@/lib/agent/config';
import { validationError } from '@/lib/agent/errors';
import { assertNotDisabled, readBody, withAgentMember } from '@/lib/agent/http';
import { acceptInbox, rejectInbox, type InboxEdits } from '@/lib/agent/learn/inbox';
import { readGenePatch, readMemoryPatch } from '@/lib/agent/member-input';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ kind: string; id: string }>;
}

function readEdits(userId: string, kind: 'gene' | 'memory', raw: unknown): InboxEdits | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw validationError('edits', 'edits must be an object');
  const edits = raw as Record<string, unknown>;
  return kind === 'gene' ? readGenePatch(userId, edits).patch : readMemoryPatch(userId, edits);
}

/**
 * `{ action: accept | reject, edits? }`. Accepting with `edits` is "edit then accept" and runs
 * through the same validation; rejecting leaves a 30-day tombstone so it is not proposed again.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { kind, id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    if (kind !== 'gene' && kind !== 'memory') throw validationError('kind', 'kind must be gene or memory');
    const body = await readBody(incoming);
    if (body.action === 'reject') {
      rejectInbox(auth.user.id, kind, id);
      return ok({ id, kind, status: 'rejected' });
    }
    if (body.action !== 'accept') throw validationError('action', 'action must be accept or reject');
    assertNotDisabled(auth.user.id);
    const config = loadAgentConfig();
    const entry = acceptInbox(auth.user.id, kind, id, readEdits(auth.user.id, kind, body.edits), {
      genePerUserCap: config.gene.perUserCap,
      memoryPerUserCap: config.memory.perUserCap,
    });
    return ok(entry);
  });
}
