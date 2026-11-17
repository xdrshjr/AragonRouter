/**
 * Per-content-hash async mutex (spec §5.8.2 rule 4).
 *
 * A store places a file and then inserts its row; a purge counts the rows and then
 * unlinks the file. Without one shared lock per hash, a purge can land between the
 * store's `rename` and its `INSERT`, see "no live row", and delete the file the new row
 * is about to point at. Everything that creates, keeps or removes a file takes this lock.
 */

const LOCKS_KEY = Symbol.for('aragon.media.assets.shaLocks');

type LockTable = Map<string, Promise<void>>;

/** One table per process, even when the module is evaluated twice (dev reloads, bundles). */
function getLockTable(): LockTable {
  const holder = globalThis as unknown as Record<symbol, LockTable | undefined>;
  const existing = holder[LOCKS_KEY];
  if (existing) return existing;
  const created: LockTable = new Map();
  holder[LOCKS_KEY] = created;
  return created;
}

/**
 * Run `work` while holding the lock of `sha256`; callers for the same hash queue in order.
 * The lock is released whether `work` returns or throws.
 */
export async function withShaLock<T>(sha256: string, work: () => Promise<T>): Promise<T> {
  const table = getLockTable();
  const previous = table.get(sha256) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => held);
  table.set(sha256, tail);
  await previous;
  try {
    return await work();
  } finally {
    release();
    if (table.get(sha256) === tail) table.delete(sha256);
  }
}
