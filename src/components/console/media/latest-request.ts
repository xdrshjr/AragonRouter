/**
 * "Only the newest request may answer": a sequence number plus an abort, with no framework in
 * it so the ordering can be tested with plain promises.
 *
 * A member who edits the search box quickly sends several requests; the network may answer
 * them out of order, and the slow answer to an old query must not replace the results of the
 * newest one. Every `begin` supersedes the previous request: it is aborted (the browser stops
 * waiting for it) and, should its answer arrive anyway, `isCurrent` says so and the caller
 * drops it.
 */

export interface LatestRequest {
  /** Pass to `fetch`; fires when a newer request begins or the guard is cancelled. */
  signal: AbortSignal;
  /** False once a newer request began or the guard was cancelled: drop this answer. */
  isCurrent: () => boolean;
}

export interface LatestRequestGuard {
  /** Start a request; whichever request was current before it is superseded. */
  begin: () => LatestRequest;
  /** Supersede the current request without starting another (the owner went away). */
  cancel: () => void;
}

/** Create the guard of one request source (one search box). */
export function createLatestRequestGuard(): LatestRequestGuard {
  let sequence = 0;
  let controller: AbortController | null = null;

  const cancel = (): void => {
    sequence += 1;
    controller?.abort();
    controller = null;
  };

  const begin = (): LatestRequest => {
    cancel();
    const mine = sequence;
    const own = new AbortController();
    controller = own;
    return { signal: own.signal, isCurrent: () => mine === sequence };
  };

  return { begin, cancel };
}
