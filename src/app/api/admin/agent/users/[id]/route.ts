import { ok } from '@/lib/api-helpers';
import { eraseUserAgentData, getAdminUser } from '@/lib/agent/admin-service';
import { writeAudit } from '@/lib/agent/audit';
import { notFoundError, validationError } from '@/lib/agent/errors';
import { readBody, readOptionalBody, requireConfirm, withAgentAdmin } from '@/lib/agent/http';
import { setDisabledByAdmin } from '@/lib/agent/prefs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface Params {
  params: Promise<{ id: string }>;
}

function requireUser(id: string): NonNullable<ReturnType<typeof getAdminUser>> {
  const user = getAdminUser(id);
  if (!user) throw notFoundError('user');
  return user;
}

/** One user's aggregates, preferences and 30-day usage: no content. */
export async function GET(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentAdmin(request, () => ok(requireUser(id)));
}

/** `{ disabled, reason? }`: pause or resume this user's augmentations (audited). */
export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentAdmin(request, async (incoming, auth) => {
    requireUser(id);
    const body = await readBody(incoming);
    if (typeof body.disabled !== 'boolean') throw validationError('disabled', 'disabled must be a boolean');
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) || null : null;
    setDisabledByAdmin(id, body.disabled, reason);
    writeAudit(auth.user.id, body.disabled ? 'user_disable' : 'user_enable', id, reason ?? '');
    return ok(requireUser(id));
  });
}

/** Purge the user's genes, memories and activity (`{ "confirm": true }`, audited). */
export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return withAgentAdmin(request, async (incoming, auth) => {
    requireUser(id);
    requireConfirm(await readOptionalBody(incoming));
    eraseUserAgentData(id, 'all');
    writeAudit(auth.user.id, 'user_purge', id, '');
    return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  });
}
