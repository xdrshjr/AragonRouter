const WINDOW_MS = 60_000;
/** Beyond this many tracked keys the least recently used entry is dropped. */
const TRACKED_MAX = 5000;
const WINDOW_KEY = Symbol.for('aragon.credentialRateWindow');

/**
 * Per-process sliding window of recent attempts, for keys that carry an `rpm_limit`.
 *
 * It only steers the order keys are tried in (a soft cap): the counts are lost on restart
 * and are not shared between processes, and the upstream's own 429 plus rotation remain
 * the real limiter. `globalThis` so duplicated bundles share one map.
 */
function attempts(): Map<string, number[]> {
  const holder = globalThis as unknown as Record<symbol, Map<string, number[]> | undefined>;
  let map = holder[WINDOW_KEY];
  if (!map) {
    map = new Map();
    holder[WINDOW_KEY] = map;
  }
  return map;
}

function recent(stamps: readonly number[], now: number): number[] {
  const cutoff = now - WINDOW_MS;
  const first = stamps.findIndex((stamp) => stamp > cutoff);
  return first < 0 ? [] : stamps.slice(first);
}

/** Record one upstream attempt made with `credentialId`. */
export function noteAttempt(credentialId: string, now: number = Date.now()): void {
  const map = attempts();
  const stamps = recent(map.get(credentialId) ?? [], now);
  stamps.push(now);
  // Re-insert so the map's iteration order doubles as an LRU list.
  map.delete(credentialId);
  map.set(credentialId, stamps);
  if (map.size > TRACKED_MAX) {
    const oldest = map.keys().next();
    if (!oldest.done) map.delete(oldest.value);
  }
}

/** Attempts made with this key in the last minute. */
export function attemptsInWindow(credentialId: string, now: number = Date.now()): number {
  const stamps = attempts().get(credentialId);
  return stamps ? recent(stamps, now).length : 0;
}

/** Share of the soft limit already used in the last minute (1 or more = at the limit). */
export function loadRatio(credentialId: string, limit: number, now: number = Date.now()): number {
  return limit > 0 ? attemptsInWindow(credentialId, now) / limit : 0;
}

export function isAtLimit(credentialId: string, limit: number, now: number = Date.now()): boolean {
  return loadRatio(credentialId, limit, now) >= 1;
}

/** Forget every counter (tests, and a provider-wide reset). */
export function clearRateWindow(): void {
  attempts().clear();
}
