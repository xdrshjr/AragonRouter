import type { CredentialPublic } from '@/components/console/types';

/**
 * Row selection as a `Set` of ids: toggling one of a thousand rows is O(1) and a row can
 * ask "am I selected?" without scanning an array. Every helper returns a new set (or the
 * same one when nothing changed) so React sees a real change only when there is one.
 */

export const NO_SELECTION: ReadonlySet<string> = new Set<string>();

export function toggleSelected(
  selection: ReadonlySet<string>,
  id: string,
  selected: boolean,
): ReadonlySet<string> {
  if (selection.has(id) === selected) return selection;
  const next = new Set(selection);
  if (selected) next.add(id);
  else next.delete(id);
  return next;
}

export function addSelected(
  selection: ReadonlySet<string>,
  ids: readonly string[],
): ReadonlySet<string> {
  const next = new Set(selection);
  ids.forEach((id) => next.add(id));
  return next.size === selection.size ? selection : next;
}

export function removeSelected(
  selection: ReadonlySet<string>,
  ids: ReadonlySet<string> | readonly string[],
): ReadonlySet<string> {
  const doomed = ids instanceof Set ? ids : new Set(ids);
  const next = new Set([...selection].filter((id) => !doomed.has(id)));
  return next.size === selection.size ? selection : next;
}

export interface HeaderCheckboxState {
  checked: boolean;
  indeterminate: boolean;
}

/** State of the "select all loaded rows" box in the table header. */
export function headerCheckboxState(
  items: readonly CredentialPublic[],
  selection: ReadonlySet<string>,
): HeaderCheckboxState {
  if (items.length === 0 || selection.size === 0) return { checked: false, indeterminate: false };
  const selectedLoaded = items.reduce((count, item) => count + (selection.has(item.id) ? 1 : 0), 0);
  const all = selectedLoaded === items.length;
  return { checked: all, indeterminate: selectedLoaded > 0 && !all };
}

/** Ids of the loaded rows, in table order. */
export function loadedIds(items: readonly CredentialPublic[]): string[] {
  return items.map((item) => item.id);
}

/**
 * Whether to offer "select all N matching": only while every loaded row is selected and
 * more rows exist than are loaded.
 */
export function shouldOfferSelectAllMatching(
  items: readonly CredentialPublic[],
  selection: ReadonlySet<string>,
  hasMore: boolean,
): boolean {
  if (!hasMore || items.length === 0) return false;
  return items.every((item) => selection.has(item.id));
}

/**
 * Whether removing or switching off `ids` could leave the provider with no enabled key.
 *
 * Keys that are not loaded are counted as enabled (the worst case), so the warning errs
 * toward showing; the only cost of a false alarm is one extra sentence in a dialog.
 */
export function wouldEmptyPool(
  enabledInPool: number,
  items: readonly CredentialPublic[],
  ids: readonly string[],
): boolean {
  if (enabledInPool <= 0) return false;
  const loaded = new Map(items.map((item) => [item.id, item]));
  let enabledAffected = 0;
  for (const id of ids) {
    const known = loaded.get(id);
    if (known === undefined || known.enabled) enabledAffected += 1;
  }
  return enabledInPool - enabledAffected <= 0;
}

/**
 * Ids between two rows, inclusive, in table order (Shift + click).
 *
 * `anchorId` is the row last clicked without Shift. An anchor that is no longer visible
 * (filtered away, deleted) leaves just the target, as a plain click would.
 */
export function selectRange(
  anchorId: string | null,
  targetId: string,
  visibleIds: readonly string[],
): string[] {
  const target = visibleIds.indexOf(targetId);
  if (target < 0) return [];
  const anchor = anchorId === null ? -1 : visibleIds.indexOf(anchorId);
  if (anchor < 0) return [targetId];
  const [from, to] = anchor <= target ? [anchor, target] : [target, anchor];
  return visibleIds.slice(from, to + 1);
}
