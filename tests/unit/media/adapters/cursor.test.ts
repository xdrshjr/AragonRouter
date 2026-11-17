import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '@/lib/media/adapters/cursor';
import { MediaValidationError } from '@/lib/media/errors';
import { catchError } from './helpers';

const PROVIDER_ID = '0b9d7c1e-5a24-4f0e-9c52-6d2f7a1b3c4d';

function forge(payload: unknown): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

describe('search cursor', () => {
  it('round_trips_the_provider_id_and_the_page', () => {
    const cursor = { providerId: PROVIDER_ID, page: 3 };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it('is_the_base64url_of_the_documented_payload', () => {
    const encoded = encodeCursor({ providerId: 'p1', page: 2 });
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))).toEqual({
      v: 1,
      p: 'p1',
      page: 2,
    });
  });

  const invalid: Array<[string, string]> = [
    ['an_empty_string', ''],
    ['text_that_is_not_base64url', 'not a cursor!'],
    ['base64_with_padding_and_plus', 'ab+/=='],
    ['base64_of_non_json', Buffer.from('hello').toString('base64url')],
    ['a_json_array', forge([1, 2])],
    ['json_null', forge(null)],
    ['an_unknown_version', forge({ v: 2, p: 'p1', page: 1 })],
    ['a_missing_version', forge({ p: 'p1', page: 1 })],
    ['a_missing_provider', forge({ v: 1, page: 1 })],
    ['a_non_string_provider', forge({ v: 1, p: 7, page: 1 })],
    ['a_provider_with_unsafe_characters', forge({ v: 1, p: 'a b/../c', page: 1 })],
    ['page_zero', forge({ v: 1, p: 'p1', page: 0 })],
    ['a_negative_page', forge({ v: 1, p: 'p1', page: -3 })],
    ['a_fractional_page', forge({ v: 1, p: 'p1', page: 1.5 })],
    ['a_string_page', forge({ v: 1, p: 'p1', page: '2' })],
    ['an_absurd_page', forge({ v: 1, p: 'p1', page: 1_000_000 })],
    ['an_over_long_cursor', 'A'.repeat(513)],
  ];

  it.each(invalid)('rejects_%s_as_invalid_cursor', (_name, raw) => {
    const error = catchError(() => decodeCursor(raw));
    expect(error).toBeInstanceOf(MediaValidationError);
    expect((error as MediaValidationError).code).toBe('invalid_cursor');
    expect((error as MediaValidationError).status).toBe(400);
  });

  it('rejects_a_non_string_input', () => {
    expect(() => decodeCursor(undefined as unknown as string)).toThrow(MediaValidationError);
  });

  it('does_not_quote_the_input_in_the_error_message', () => {
    const error = catchError(() => decodeCursor('secret-value!'));
    expect((error as Error).message).not.toContain('secret-value');
  });
});
