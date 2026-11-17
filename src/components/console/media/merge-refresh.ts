/**
 * The two rules behind a paged list that refreshes without losing the member's place: how a
 * freshly loaded first page joins what is already on screen, and whether a restart of the list
 * is a refresh at all or a change of what the list is about.
 */

import { mergeById } from '@/components/console/media/studio-state';

export interface LoadedList<T> {
  items: readonly T[];
  /** Where the next older page starts, or `null` once the list reached its end. */
  cursor: string | null;
}

export interface FirstPage<T> {
  data: readonly T[];
  nextCursor: string | null;
}

/**
 * The list after its first page was fetched again: the page's entries in front (they are the
 * newest and carry the fresh state), then whatever the member had loaded beyond them.
 *
 * The page's own cursor is only right when the page reaches as far as the list did. When older
 * pages were loaded they lie past the page, so the list keeps pointing at where it stopped.
 */
export function mergeRefreshedFirstPage<T extends { id: string }>(
  loaded: LoadedList<T>,
  page: FirstPage<T>,
): { items: T[]; cursor: string | null } {
  const pageIds = new Set(page.data.map((entry) => entry.id));
  const isCoveredByPage = loaded.items.every((entry) => pageIds.has(entry.id));
  return {
    items: mergeById(page.data, loaded.items),
    cursor: isCoveredByPage ? page.nextCursor : loaded.cursor,
  };
}

/** Everything whose change makes a paged list load its first page again. */
export interface RestartKeys {
  /** What the list is about (the type filter, the status filter). */
  filter: readonly unknown[];
  /** The member pressed the refresh button. */
  nonce: number;
  /** The Studio saw something new that the list may be missing. */
  refreshKey: number;
}

function isSameFilter(previous: readonly unknown[], next: readonly unknown[]): boolean {
  return previous.length === next.length && previous.every((value, i) => Object.is(value, next[i]));
}

/**
 * True when only the Studio's refresh key moved. That is "something new may be there", which
 * must not throw away the pages already loaded; a new filter or the refresh button are the
 * member asking for a different or a clean list.
 */
export function isRefreshOnly(previous: RestartKeys | null, next: RestartKeys): boolean {
  if (previous === null) return false;
  return (
    previous.nonce === next.nonce &&
    previous.refreshKey !== next.refreshKey &&
    isSameFilter(previous.filter, next.filter)
  );
}
