import { okList } from '@/lib/api-helpers';
import { describeCapabilitiesForAdmin } from '@/lib/media/view';
import { withMediaAdmin } from './_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The capability matrix: one row per capability (always six) with the switch, the default
 * daily quota, readiness, the tier grants and today's call / error counts (spec 7.3).
 *
 * @returns `200 {data: CapabilityAdminDto[6]}`; `401` for no session, `403` for a member.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaAdmin(request, () => okList(describeCapabilitiesForAdmin(Date.now())));
}
