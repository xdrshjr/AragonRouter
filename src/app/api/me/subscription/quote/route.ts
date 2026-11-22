import { ok, withAuth } from '@/lib/api-helpers';
import { quoteForUser } from '@/lib/billing/create-order';
import { billingGuard, readParam } from '@/lib/billing/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Price a purchase before ordering: `?plan=advanced&periods=1`. */
export async function GET(request: Request): Promise<Response> {
  return withAuth(request, (incoming, context) =>
    billingGuard(() => {
      const url = new URL(incoming.url);
      const quote = quoteForUser(
        context.user,
        readParam(url, 'plan'),
        readParam(url, 'periods') ?? '1',
      );
      return ok({ ...quote, currency: 'CNY' });
    }),
  );
}
