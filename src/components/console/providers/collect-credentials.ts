import { listCredentials } from '@/components/console/api';
import {
  CREDENTIAL_PAGE_SIZE_MAX,
  PROVIDER_CREDENTIALS_MAX,
  type CredentialPublic,
} from '@/components/console/types';
import type { PoolFilters } from '@/components/console/providers/credential-pool-state';

/** Enough pages for a full pool plus slack; a stuck cursor can never loop past it. */
const MAX_PAGES = Math.ceil(PROVIDER_CREDENTIALS_MAX / CREDENTIAL_PAGE_SIZE_MAX) + 2;

/**
 * Walk every page of the current view and return all the keys it matches.
 *
 * "Select all matching" and "Test all" act on the whole view, not on the rows that
 * happen to be loaded, so they page through the list first (500 per request, the largest
 * page the gateway serves). `onProgress` reports the running count for a status line.
 */
export async function collectCredentials(
  providerId: string,
  filters: PoolFilters,
  signal: AbortSignal,
  onProgress?: (loaded: number) => void,
): Promise<CredentialPublic[]> {
  const collected: CredentialPublic[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await listCredentials(
      providerId,
      { search: filters.search, status: filters.status, limit: CREDENTIAL_PAGE_SIZE_MAX, cursor },
      signal,
    );
    collected.push(...result.data);
    onProgress?.(collected.length);
    if (result.nextCursor === null || result.nextCursor === cursor) break;
    cursor = result.nextCursor;
  }
  return collected;
}
