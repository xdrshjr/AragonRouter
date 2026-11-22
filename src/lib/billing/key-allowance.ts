import { getUserById } from '@/lib/users';
import { isEnforcementOn } from './config';
import { resolveEntitlement } from './subscriptions';
import { countActiveKeys } from './usage';
import { PLAN_KEY_LIMIT_PREFIX } from './types';

/**
 * Key-count ceiling of the plan (spec 5.6). Returned as a message (not thrown) so `apikeys.ts`
 * can raise its own `ApiKeyValidationError` without a module cycle.
 *
 * Applies to members creating their own keys and to skill-install keys; an administrator
 * minting a key for a member is an operational override and is not checked here.
 *
 * @returns the refusal message, or `null` when one more key is allowed.
 */
export function getKeyAllowanceViolation(userId: string, now: number = Date.now()): string | null {
  if (!isEnforcementOn()) return null;
  if (getUserById(userId)?.role === 'admin') return null;
  const { plan, exempt } = resolveEntitlement(userId, now);
  if (exempt || plan.maxActiveKeys <= 0) return null;
  if (countActiveKeys(userId) < plan.maxActiveKeys) return null;
  return (
    `${PLAN_KEY_LIMIT_PREFIX} your ${plan.nameEn} plan allows ${plan.maxActiveKeys} active keys; ` +
    'revoke one or upgrade (existing keys are not removed when a plan is downgraded)'
  );
}
