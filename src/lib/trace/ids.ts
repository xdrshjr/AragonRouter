import { randomBytes } from 'node:crypto';

/**
 * A trace id: 32 hex characters, the same shape as `user_sessions.id` and a
 * dash-stripped `crypto.randomUUID` (spec §4).
 *
 * It comes from the CSPRNG rather than a counter because §5.3 samples on its first two
 * hex digits: a sequential id would sample in blocks instead of uniformly.
 */
export function createTraceId(): string {
  return randomBytes(16).toString('hex');
}

/** True for the 32-hex shape `createTraceId()` produces; route handlers validate with it. */
export function isTraceId(value: string): boolean {
  return /^[0-9a-f]{32}$/.test(value);
}
