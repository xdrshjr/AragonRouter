import { okList } from '@/lib/api-helpers';
import { PROVIDER_PRESETS } from '@/lib/media/presets';
import { describePreset } from '@/lib/media/view';
import { withMediaAdmin } from '../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The preset catalog the "new upstream" form is driven by: which products exist per
 * capability, their default base URL, the parameters the form must render and how a key is
 * probed. Static data, but admin-only like the rest of the surface.
 *
 * @returns `200 {data: PresetDto[]}`.
 */
export async function GET(request: Request): Promise<Response> {
  return withMediaAdmin(request, () => okList(PROVIDER_PRESETS.map(describePreset)));
}
