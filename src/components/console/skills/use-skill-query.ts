'use client';

import { useAdminQuery, type AdminQueryState } from '@/components/console/use-admin-query';
import { useSessionExpiryRedirect } from '@/components/console/AuthGuard';

/**
 * `useAdminQuery` plus the shell's "session expired" hand-off for a 401.
 *
 * Every other console scope does this in one line rather than repeating the redirect in each
 * panel; the skill panels read `/api/me/skills/**` and `/api/admin/skills/**` through the same
 * transport, so an expired session there must reopen the login dialog instead of printing
 * "request failed" (C-SHELL).
 */
export function useSkillQuery<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: readonly unknown[],
): AdminQueryState<T> {
  const query = useAdminQuery(loader, deps);
  useSessionExpiryRedirect(query.error);
  return query;
}
