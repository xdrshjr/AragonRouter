import { ok } from '@/lib/api-helpers';
import { setCapabilityDefaultLimit, setCapabilityEnabled } from '@/lib/media/catalog';
import { CapabilityNotFoundError, MediaValidationError } from '@/lib/media/errors';
import { describeCapabilitiesForAdmin } from '@/lib/media/view';
import {
  adminActorOf,
  readAdminBody,
  readOptionalBoolean,
  requireCapabilityId,
  withMediaAdmin,
} from '../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CapabilityRouteContext {
  params: Promise<{ id: string }>;
}

/** `defaultDailyLimit` must arrive as a number; the range check is the catalog's. */
function readDailyLimit(body: Record<string, unknown>): number | undefined {
  const value = body.defaultDailyLimit;
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'number') return value;
  throw new MediaValidationError(
    'defaultDailyLimit must be an integer between 0 and 100000',
    'invalid_request',
    'defaultDailyLimit',
  );
}

/**
 * Switch a capability on or off and / or change its default daily quota.
 *
 * Body: `{enabled?: boolean, defaultDailyLimit?: integer 0..100000}` (`0` = unlimited). A
 * value equal to the stored one writes nothing and logs nothing. Both fields are checked
 * before either is applied, so a bad quota cannot leave the switch half changed.
 *
 * @returns `200 {data: CapabilityAdminDto}`; `404` for an id outside the six capabilities;
 *   `400` for a malformed field.
 */
export async function PATCH(request: Request, context: CapabilityRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const id = requireCapabilityId((await context.params).id);
    const body = await readAdminBody(incoming);
    const isEnabled = readOptionalBoolean(body, 'enabled');
    const defaultDailyLimit = readDailyLimit(body);
    const actor = adminActorOf(auth);
    if (defaultDailyLimit !== undefined) setCapabilityDefaultLimit(id, defaultDailyLimit, actor);
    if (isEnabled !== undefined) setCapabilityEnabled(id, isEnabled, actor);
    const row = describeCapabilitiesForAdmin(Date.now()).find((entry) => entry.id === id);
    if (!row) throw new CapabilityNotFoundError(`unknown capability: ${id}`);
    return ok(row);
  });
}
