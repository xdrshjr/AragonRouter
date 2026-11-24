/**
 * The happy-eyeballs window, widened once per process.
 *
 * Node's own default is 250 ms. A paid media call runs for 1-16 s, so an upstream CDN address that
 * needs ~700 ms to connect is not dead, merely slow - yet the default window drops it, the only
 * IPv6 candidate fails at once with `ENETUNREACH`, and the whole connection ends as
 * `connect ETIMEDOUT` (see `docs/diagnoses/agent-video-submission-unknown`). The direct media path
 * uses the bundled global `fetch`, whose connector exposes no per-call knob, so the window is
 * widened once here instead.
 *
 * This module imports `node:net`, so it may only ever be loaded from the positive nodejs branch of
 * `register()`: `instrumentation.ts` is also compiled for the Edge runtime, and a `node:` import
 * that compilation can see fails it with `UnhandledSchemeError` (spec CG `P1-2`).
 */

/** How long one address gets to answer a TCP handshake. */
export const FAMILY_ATTEMPT_TIMEOUT_MS = 1500;

/**
 * Widen the connect window of the global `fetch` connector for the whole process.
 *
 * Idempotent: the setter only stores a number, so the second call is the same call.
 */
export async function applyConnectWindow(): Promise<void> {
  const net = await import('node:net');
  net.setDefaultAutoSelectFamilyAttemptTimeout(FAMILY_ATTEMPT_TIMEOUT_MS);
}
