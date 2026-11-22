import { ok, withAdmin } from '@/lib/api-helpers';
import {
  assertBillingConfigAdmin,
  toPublicConfig,
  updateBillingConfig,
  type BillingConfigPatch,
} from '@/lib/billing/config';
import { billingGuard, readJsonObject } from '@/lib/billing/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Payment mode, limit enforcement and ZPay merchant settings (the key is never returned). */
export async function GET(request: Request): Promise<Response> {
  return withAdmin(request, (_incoming, context) =>
    billingGuard(() => {
      assertBillingConfigAdmin(context.user);
      return ok(toPublicConfig());
    }),
  );
}

/**
 * Partial update. `zpay.key` is the only place a plaintext key is accepted: it is sealed at
 * once and later answered only as `keyConfigured` + a masked hint. Switching to real payments
 * needs `confirm: 'ZPAY'` and a complete configuration.
 */
export async function PATCH(request: Request): Promise<Response> {
  return withAdmin(request, async (incoming, context) => {
    const parsed = await readJsonObject(incoming);
    if (!parsed.ok) return parsed.response;
    return billingGuard(() => {
      assertBillingConfigAdmin(context.user);
      return ok(updateBillingConfig(parsed.body as BillingConfigPatch, context.user.id));
    });
  });
}
