/**
 * The slice of a recorder this module needs.
 *
 * Declared structurally instead of imported: `recorder.ts` imports `registerTrace` from here,
 * so an import back would make the two modules a cycle, and the repository's graph guard fails
 * the build for one. Nothing is lost - the recorder still satisfies this shape by construction.
 */
export interface RegisteredTrace {
  readonly traceId: string;
  flush(requestLogId: string | null): void;
}

/**
 * C-TRACE: the explicit `trace_id -> recorder` registry (spec §5.7 RV-03).
 *
 * Why a map and not `AsyncLocalStorage`: this project already passes cross-cutting state
 * through explicit channels (the media concurrency counter lives on a `Symbol.for` global),
 * and implicit context cannot be replayed deterministically from a unit test. With a map, a
 * test can call `getTrace(id)` and assert exactly one flush happened.
 *
 * The map only ever holds traces that are mid-flight. `finishTrace()` removes the entry
 * *before* writing, so two concurrent paths that both reach the log writer cannot both flush -
 * the second one finds nothing and returns quietly.
 */

const open = new Map<string, RegisteredTrace>();

/**
 * How many unfinished traces may be held at once.
 *
 * A leak would only happen if a request died between `openTrace()` and `persistLog()`. The
 * cap turns that theoretical leak into a bounded one: the oldest entry is dropped (and
 * warned about) instead of growing the map for the lifetime of the process.
 */
const MAX_OPEN_TRACES = 1_000;

/** Register a fresh recorder. Re-registering the same id replaces it (tests rely on that). */
export function registerTrace(recorder: RegisteredTrace): void {
  if (!recorder.traceId) return;
  if (!open.has(recorder.traceId) && open.size >= MAX_OPEN_TRACES) {
    const oldest = open.keys().next();
    if (!oldest.done) {
      open.delete(oldest.value);
      console.warn(`[trace] registry full (${MAX_OPEN_TRACES}); dropped the oldest open trace.`);
    }
  }
  open.set(recorder.traceId, recorder);
}

/** The recorder of an in-flight trace, or `null` once it has been finished. */
export function getTrace(traceId: string | null | undefined): RegisteredTrace | null {
  if (!traceId) return null;
  return open.get(traceId) ?? null;
}

/** Number of traces currently held. Test-only: production code never reads it. */
export function openTraceCount(): number {
  return open.size;
}

/**
 * The single close-out point of a capture (spec §5.7).
 *
 * Called from `persistLog()` - the only function that writes a `request_logs` row, which is
 * why it is the only place a trace can be closed reliably: the 18 call sites span the plain
 * path, the routed path and the stream pumps, and the stream pumps cannot be wrapped in an
 * outer transaction.
 *
 * Silent by design: an unknown or already-finished id is the normal case for the retry paths.
 */
export function finishTrace(traceId: string | null, requestLogId: string | null): void {
  if (!traceId) return;
  const recorder = open.get(traceId);
  if (!recorder) return;
  // Remove first: that is what makes the flush single-shot under concurrency.
  open.delete(traceId);
  recorder.flush(requestLogId);
}

/** Drop an open trace without writing it. Only used when a request is abandoned outright. */
export function dropTrace(traceId: string | null): void {
  if (!traceId) return;
  open.delete(traceId);
}

/** Test hook: forget every open trace between cases. */
export function resetTraceRegistryForTests(): void {
  open.clear();
}
