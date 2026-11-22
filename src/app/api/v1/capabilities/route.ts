import { ok } from '@/lib/api-helpers';
import { ensureCapabilityCatalog } from '@/lib/media/catalog';
import { describeCapabilitiesFor } from '@/lib/media/view';
import { withMediaCaller } from '../media/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The six capabilities as this caller sees them: switch, availability, form limits and the
 * caller's own quota (spec §7.2). Nothing about upstreams or credentials is ever included.
 *
 * The catalogue is seeded here as well as at boot so the first request after an upgrade
 * already has rows to describe (spec §5.5).
 *
 * @returns `200 {data: CapabilityClientDto[6]}`, or `401` without a valid key or session.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaCaller(request, 'capabilities', async (caller) => {
    ensureCapabilityCatalog();
    return ok(describeCapabilitiesFor(caller, Date.now()));
  }, { allowPass: true });
}
