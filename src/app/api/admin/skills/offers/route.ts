import { okList } from '@/lib/api-helpers';
import { SkillError } from '@/lib/agent/skills/errors';
import { withSkillAdmin } from '@/lib/agent/skills/http';
import { listOffers } from '@/lib/agent/skills/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const OFFER_STATUSES = ['offered', 'adopted', 'rejected'] as const;

type OfferStatus = (typeof OFFER_STATUSES)[number];

/** `offered` is the queue waiting for review, which is what the page opens on. */
function readStatus(params: URLSearchParams): OfferStatus {
  const raw = params.get('status');
  if (raw === null || raw === '') return 'offered';
  if ((OFFER_STATUSES as readonly string[]).includes(raw)) return raw as OfferStatus;
  throw new SkillError('SKILL_VALIDATION', `status must be one of ${OFFER_STATUSES.join(', ')}`, {
    field: 'status',
  });
}

/** Members' shared skills in one review state, newest first. */
export async function GET(request: Request): Promise<Response> {
  return withSkillAdmin(request, async (incoming) => {
    const status = readStatus(new URL(incoming.url).searchParams);
    return okList(listOffers(status));
  });
}
