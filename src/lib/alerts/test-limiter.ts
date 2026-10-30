const WINDOW_MS = 60_000;
export const TEST_SENDS_PER_WINDOW = 3;
const SLOT_KEY = Symbol.for('aragon.alertTestLimiter');

function windows(): Map<string, number[]> {
  const holder = globalThis as unknown as Record<symbol, Map<string, number[]> | undefined>;
  return (holder[SLOT_KEY] ??= new Map());
}

/**
 * Sliding-window limiter for the "Send test" button, keyed by admin user id. In-process on
 * purpose (a restart clears it): it is a courtesy to the receiver, not a security control.
 */
export function consumeTestSlot(userId: string, now: number = Date.now()): boolean {
  const map = windows();
  const recent = (map.get(userId) ?? []).filter((stamp) => now - stamp < WINDOW_MS);
  if (recent.length >= TEST_SENDS_PER_WINDOW) {
    map.set(userId, recent);
    return false;
  }
  map.set(userId, [...recent, now]);
  return true;
}

export function resetTestLimiterForTests(): void {
  windows().clear();
}
