import { jsonResponse, ok, withAdmin } from '@/lib/api-helpers';
import { assertBillingConfigAdmin } from '@/lib/billing/config';
import { BillingNotConfiguredError } from '@/lib/billing/errors';
import { billingGuard } from '@/lib/billing/http';
import { getZPayProvider } from '@/lib/billing/providers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 6;
const recent = new Map<string, number[]>();

/** Six probes per minute per administrator: the endpoint makes an outbound request. */
function isLimited(userId: string, now: number): boolean {
  const hits = (recent.get(userId) ?? []).filter((at) => now - at < WINDOW_MS);
  if (hits.length >= MAX_PER_WINDOW) {
    recent.set(userId, hits);
    return true;
  }
  recent.set(userId, [...hits, now]);
  return false;
}

/**
 * Connectivity probe: asks the configured gateway about a non-existent order and classifies the
 * answer. Advisory only (merchant messages differ between EPay implementations), never a gate.
 */
export async function POST(request: Request): Promise<Response> {
  return withAdmin(request, (_incoming, context) =>
    billingGuard(async () => {
      assertBillingConfigAdmin(context.user);
      if (isLimited(context.user.id, Date.now())) {
        return jsonResponse(
          { error: { message: 'too many tests, retry in a minute', code: 'rate_limited' } },
          429,
        );
      }
      const provider = getZPayProvider();
      if (!provider) throw new BillingNotConfiguredError(['apiUrl', 'pid', 'key'], 400);
      return ok(await provider.ping());
    }),
  );
}
