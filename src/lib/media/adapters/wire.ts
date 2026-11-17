/**
 * Small readers shared by the adapters: they narrow `unknown` JSON into typed fields and
 * turn every shortfall into an `AdapterContractError` with a stable code.
 *
 * Two families, because two kinds of people can be wrong: the `read*Field` helpers judge a
 * *client's* request (`invalid_request`, the field name goes into the message), while
 * `parseJsonRecord` and the `pick*` helpers judge an *upstream's* answer
 * (`invalid_provider_response`). Neither ever puts user content or a secret in a message.
 */

import { AdapterContractError } from '../errors';

export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function invalidRequest(message: string, field: string): AdapterContractError {
  return new AdapterContractError('invalid_request', message, field);
}

export function invalidResponse(message: string): AdapterContractError {
  return new AdapterContractError('invalid_provider_response', message);
}

/** Characters as a person counts them (an emoji is one), not UTF-16 units. */
export function countCharacters(text: string): number {
  return Array.from(text).length;
}

/* ------------------------------------------------------------------ *
 * Request side (a client's JSON body)
 * ------------------------------------------------------------------ */

/** The request body as an object. */
export function requireBody(raw: unknown): JsonRecord {
  if (!isRecord(raw)) throw invalidRequest('the request body must be a JSON object', 'body');
  return raw;
}

export interface TextFieldOptions {
  maxLength: number;
  required: boolean;
}

/** A trimmed string field; `undefined` when optional and absent or blank. */
export function readTextField(
  body: JsonRecord,
  field: string,
  options: TextFieldOptions & { required: true },
): string;
export function readTextField(
  body: JsonRecord,
  field: string,
  options: TextFieldOptions,
): string | undefined;
export function readTextField(
  body: JsonRecord,
  field: string,
  options: TextFieldOptions,
): string | undefined {
  const value = body[field];
  if (value === undefined || value === null) {
    if (options.required) throw invalidRequest(`${field} is required`, field);
    return undefined;
  }
  if (typeof value !== 'string') throw invalidRequest(`${field} must be a string`, field);
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    if (options.required) throw invalidRequest(`${field} must not be empty`, field);
    return undefined;
  }
  // A character is at most two UTF-16 units, so a longer string is rejected before the
  // (linear) exact count runs on what may be megabytes of hostile input.
  const isTooLong =
    trimmed.length > options.maxLength * 2 || countCharacters(trimmed) > options.maxLength;
  if (isTooLong) {
    throw invalidRequest(`${field} must be at most ${options.maxLength} characters`, field);
  }
  return trimmed;
}

/** A trimmed string field whose size another rule bounds (a URL, a data URI). */
export function readOpaqueStringField(body: JsonRecord, field: string): string | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw invalidRequest(`${field} must be a string`, field);
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/** One of a closed set of strings; absent means `fallback`. */
export function readChoiceField<T extends string>(
  body: JsonRecord,
  field: string,
  choices: readonly T[],
  fallback: T,
): T {
  const value = body[field];
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'string' && (choices as readonly string[]).includes(value)) {
    return value as T;
  }
  throw invalidRequest(`${field} must be one of: ${choices.join(', ')}`, field);
}

/** The spelling of "no filter" the reference implementation used for its search filters. */
export const NO_FILTER = 'all';

/** An optional filter: absent or `all` means "do not filter" and yields `undefined`. */
export function readOptionalChoiceField<T extends string>(
  body: JsonRecord,
  field: string,
  choices: readonly T[],
): T | undefined {
  const value = body[field];
  if (value === undefined || value === null || value === NO_FILTER) return undefined;
  if (typeof value === 'string' && (choices as readonly string[]).includes(value)) {
    return value as T;
  }
  throw invalidRequest(`${field} must be one of: ${choices.join(', ')}`, field);
}

export function readBooleanField(body: JsonRecord, field: string, fallback: boolean): boolean {
  const value = body[field];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') throw invalidRequest(`${field} must be true or false`, field);
  return value;
}

export interface IntegerFieldOptions {
  min: number;
  max: number;
  fallback: number;
  /** Clamp an over-large value to `max` instead of rejecting it (search page sizes). */
  shouldClampToMax?: boolean;
}

/** A strict integer: no strings, no fractions. */
export function readIntegerField(
  body: JsonRecord,
  field: string,
  options: IntegerFieldOptions,
): number {
  const value = body[field];
  if (value === undefined || value === null) return options.fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < options.min) {
    throw invalidRequest(`${field} must be an integer of at least ${options.min}`, field);
  }
  if (value <= options.max) return value;
  if (options.shouldClampToMax) return options.max;
  throw invalidRequest(`${field} must be at most ${options.max}`, field);
}

/** A finite number inside a closed range; `undefined` when absent. */
export function readOptionalNumberField(
  body: JsonRecord,
  field: string,
  range: { min: number; max: number },
): number | undefined {
  const value = body[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw invalidRequest(`${field} must be a number`, field);
  }
  if (value < range.min || value > range.max) {
    throw invalidRequest(`${field} must be between ${range.min} and ${range.max}`, field);
  }
  return value;
}

/* ------------------------------------------------------------------ *
 * Response side (an upstream's JSON answer)
 * ------------------------------------------------------------------ */

/** Parse an upstream body that must be a JSON object. */
export function parseJsonRecord(body: string, what: string): JsonRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    // The parser's message quotes the offending text, which may be upstream content.
    throw invalidResponse(`${what} is not valid JSON`);
  }
  if (!isRecord(parsed)) throw invalidResponse(`${what} is not a JSON object`);
  return parsed;
}

export function pickRecord(record: JsonRecord, key: string): JsonRecord | null {
  const value = record[key];
  return isRecord(value) ? value : null;
}

export function pickArray(record: JsonRecord, key: string): unknown[] | null {
  const value = record[key];
  return Array.isArray(value) ? value : null;
}

/** A non-empty string, or `null`. */
export function pickString(record: JsonRecord, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function pickNumber(record: JsonRecord, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** An id that upstreams send as a number or a string, as a string. */
export function pickIdentifier(record: JsonRecord, key: string): string | null {
  const value = record[key];
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.length > 0 ? value : null;
}
