/**
 * The "Saved" badges of the catalogue results: one entry per result, keyed so that results of
 * different catalogues never share one, and remembering which asset a saved result became so
 * that deleting the asset can take the badge back.
 */

import type { CapabilityId } from '@/components/console/capability-types';

/** Where one result's save stands in the card that shows it. */
export type SaveState = 'saving' | 'saved' | 'failed';

/** Where a result's save stands, and the asset it created once it is saved. */
export interface SaveEntry {
  state: SaveState;
  assetId: string | null;
}

export type SaveEntries = Readonly<Record<string, SaveEntry>>;

/**
 * The key of a result. A catalogue numbers its own results, so photo 123, clip 123 and sound
 * 123 are different results; the capability id (snake case, never a colon) in front makes the
 * key unambiguous even for an id that contains one.
 */
export function saveKeyOf(capabilityId: CapabilityId, resultId: string): string {
  return `${capabilityId}:${resultId}`;
}

/** The entries with `key` set to `state`; `assetId` is known once the save succeeded. */
export function markSave(
  entries: SaveEntries,
  key: string,
  state: SaveState,
  assetId: string | null = null,
): SaveEntries {
  return { ...entries, [key]: { state, assetId } };
}

/**
 * The entries without those whose asset was deleted: the result is no longer in the member's
 * assets, so it reads as "Save" again. The very same object when nothing pointed at it, so a
 * delete of an unrelated asset does not re-render the grid.
 */
export function forgetDeletedAsset(entries: SaveEntries, assetId: string): SaveEntries {
  const kept = Object.entries(entries).filter(([, entry]) => entry.assetId !== assetId);
  if (kept.length === Object.keys(entries).length) return entries;
  return Object.fromEntries(kept);
}

/** What the grid reads: the state of each result by key. */
export function saveStatesOf(entries: SaveEntries): Record<string, SaveState> {
  return Object.fromEntries(Object.entries(entries).map(([key, entry]) => [key, entry.state]));
}
