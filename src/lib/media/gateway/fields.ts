/**
 * Readers for request fields that the gateway (not an adapter) owns: counts, enums, paging.
 *
 * They throw `MediaValidationError` naming the field, so a bad value is always a 400 with a
 * stable code and never an accidental 500 (lesson L-4). The routes re-export them from
 * `_shared.ts`, which is where the spec places them.
 */

import { MediaValidationError } from '../errors';

/**
 * Pick one of a closed set of strings.
 *
 * @param fallback returned when the value is absent; without one an absent value is an error.
 * @throws MediaValidationError naming `field` when the value is missing or not allowed.
 */
export function readOneOf<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  field: string,
  fallback?: T,
): T {
  if (raw === undefined || raw === null) {
    if (fallback !== undefined) return fallback;
    throw new MediaValidationError('is required', 'invalid_request', field);
  }
  if (typeof raw === 'string' && (allowed as readonly string[]).includes(raw)) return raw as T;
  throw new MediaValidationError(`must be one of: ${allowed.join(', ')}`, 'invalid_request', field);
}

export interface IntegerRange {
  min: number;
  max: number;
  /** Used when the field is absent. */
  fallback: number;
}

/**
 * Read an optional integer inside a range.
 *
 * @throws MediaValidationError when the value is present but not an integer in range.
 */
export function readIntegerInRange(raw: unknown, field: string, range: IntegerRange): number {
  if (raw === undefined || raw === null) return range.fallback;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < range.min || raw > range.max) {
    throw new MediaValidationError(
      `must be an integer from ${range.min} to ${range.max}`,
      'invalid_request',
      field,
    );
  }
  return raw;
}

/**
 * Read a required, trimmed, non-empty string of at most `maxChars` characters.
 *
 * @throws MediaValidationError for a missing, blank or over-long value.
 */
export function readRequiredText(raw: unknown, field: string, maxChars: number): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new MediaValidationError('must be a non-empty string', 'invalid_request', field);
  }
  const text = raw.trim();
  if (text.length > maxChars) {
    throw new MediaValidationError(
      `must be at most ${maxChars} characters`,
      'invalid_request',
      field,
    );
  }
  return text;
}

/**
 * Run `task` `count` times with at most `limit` in flight, collecting every outcome.
 *
 * Failures are captured, not thrown: a batch of images is allowed to succeed in part.
 */
export async function runBatch<T>(
  count: number,
  limit: number,
  task: (index: number) => Promise<T>,
): Promise<Array<PromiseSettledResult<T>>> {
  const results: Array<PromiseSettledResult<T>> = new Array(count);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < count) {
      const index = next;
      next += 1;
      try {
        results[index] = { status: 'fulfilled', value: await task(index) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, count) }, worker));
  return results;
}
