import { ApiError } from './transport';

/**
 * Shared response-shape readers.
 *
 * The console never trusts a payload it can address: an id that is missing or blank would
 * produce a row nobody can select, open or delete, so it is a protocol fault instead. The
 * coercions here are the ones more than one scope needs; anything a single scope owns
 * (the route bounds, the log status band) stays next to its endpoint.
 */

/** The error every shape guard raises: an unusable payload, never a network problem. */
export function protocolShapeError(what: string): ApiError {
  return new ApiError(`The server returned an unexpected ${what} shape.`, 0, 'protocol');
}

/** An id that is missing, blank or not a string is unusable - refuse it loudly. */
export function readIdentifier(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) throw protocolShapeError(what);
  return value;
}

/** `null` for absent/blank text, so a header cell never renders `"   "`. */
export function readOptionalText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** A finite positive count, or `0` - a table must never print `NaN` or `Infinity`. */
export function readCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

/** An optional counter: `null` when absent, never `NaN`; `0` is a real measurement. */
export function readOptionalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.trunc(value)
    : null;
}
