import { ok } from '@/lib/api-helpers';
import { validationError } from '@/lib/agent/errors';
import { readBody, withAgentMember } from '@/lib/agent/http';
import { readAdviceVerdict, setAdviceFeedback } from '@/lib/agent/run-feedback';
import { keyNamesOf, toRunDto } from '@/lib/agent/view';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

/**
 * `{ verdict: 'helpful' | 'noise' | null }` rates one reflection advice (`null` withdraws it).
 * Deliberately not blocked for a user an administrator paused: a rating is metadata about advice
 * already received, not new content.
 */
export async function POST(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentMember(request, async (incoming, auth) => {
    const body = await readBody(incoming);
    const verdict = readAdviceVerdict(body.verdict);
    if (verdict === undefined) throw validationError('verdict', 'verdict must be helpful, noise or null');
    const run = setAdviceFeedback(auth.user.id, id, verdict);
    return ok({ run: toRunDto(run, keyNamesOf(auth.user.id)) });
  });
}
