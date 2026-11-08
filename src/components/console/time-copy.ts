/**
 * The words of a relative time, in the caller's language.
 *
 * `format.ts` decides *which* bucket a timestamp falls into (never / just now / N minutes /
 * N hours / N days / an absolute date); this module turns that decision into copy. The
 * split exists because the decision is locale-free and worth asserting on its own, while
 * the copy needs a dictionary and a language.
 *
 * Callers pass `now` - never `Date.now()` at render time. Inside a component that is
 * `useNow()`; in a pure helper it is a parameter threaded from the component.
 */

import {
  describeRelativeTime,
  formatDateTimeShort,
  type RelativeTimeBucket,
} from '@/components/console/format';
import type { MessageKey, Translate } from '@/i18n/types';

/**
 * Which key each bucket needs.
 *
 * A `Record` keyed by the bucket kind rather than a `switch`: the compiler then rejects a
 * new bucket that arrives without copy, and the map can be asserted without a `t`.
 * `absolute` is absent on purpose - that bucket renders a timestamp, not a word.
 */
const BUCKET_KEYS: Record<Exclude<RelativeTimeBucket['kind'], 'absolute'>, MessageKey> = {
  never: 'common.state.never',
  now: 'common.time.justNow',
  minutes: 'common.time.minutesAgo',
  hours: 'common.time.hoursAgo',
  days: 'common.time.daysAgo',
};

/** The key for one bucket; `absolute` has no key and is not accepted here. */
export function relativeTimeKey(
  bucket: Exclude<RelativeTimeBucket, { kind: 'absolute' }>,
): MessageKey {
  return BUCKET_KEYS[bucket.kind];
}

/** `just now`, `4 min ago`, `3 h ago`, `2 d ago`, then an absolute timestamp. */
export function formatRelativeIn(
  t: Translate,
  iso: string | null | undefined,
  now: number,
): string {
  const bucket = describeRelativeTime(iso, now);
  if (bucket.kind === 'absolute') return formatDateTimeShort(bucket.iso);
  if (bucket.kind === 'never' || bucket.kind === 'now') return t(relativeTimeKey(bucket));
  return t(relativeTimeKey(bucket), { count: bucket.value });
}
