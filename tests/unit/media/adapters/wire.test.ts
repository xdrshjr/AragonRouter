import { describe, expect, it } from 'vitest';
import { AdapterContractError } from '@/lib/media/errors';
import {
  countCharacters,
  parseJsonRecord,
  pickArray,
  pickIdentifier,
  pickNumber,
  pickRecord,
  pickString,
  readBooleanField,
  readChoiceField,
  readIntegerField,
  readOpaqueStringField,
  readOptionalChoiceField,
  readOptionalNumberField,
  readTextField,
  requireBody,
} from '@/lib/media/adapters/wire';
import { catchError } from './helpers';

const fieldOf = (action: () => unknown) => (catchError(action) as AdapterContractError).field;

describe('request readers', () => {
  it('requires_a_json_object_body', () => {
    expect(requireBody({ a: 1 })).toEqual({ a: 1 });
    for (const raw of [null, undefined, 'x', 3, [1]]) expect(fieldOf(() => requireBody(raw))).toBe('body');
  });

  it('reads_a_trimmed_text_field_and_enforces_presence_and_length', () => {
    expect(readTextField({ q: '  hi  ' }, 'q', { maxLength: 5, required: true })).toBe('hi');
    expect(readTextField({}, 'q', { maxLength: 5, required: false })).toBeUndefined();
    expect(readTextField({ q: '  ' }, 'q', { maxLength: 5, required: false })).toBeUndefined();
    expect(fieldOf(() => readTextField({}, 'q', { maxLength: 5, required: true }))).toBe('q');
    expect(fieldOf(() => readTextField({ q: ' ' }, 'q', { maxLength: 5, required: true }))).toBe('q');
    expect(fieldOf(() => readTextField({ q: 5 }, 'q', { maxLength: 5, required: true }))).toBe('q');
    expect(fieldOf(() => readTextField({ q: 'abcdef' }, 'q', { maxLength: 5, required: true }))).toBe('q');
  });

  it('counts_characters_the_way_a_person_does', () => {
    expect(countCharacters('a😀b')).toBe(3);
    expect(readTextField({ q: '😀😀' }, 'q', { maxLength: 2, required: true })).toBe('😀😀');
    expect(fieldOf(() => readTextField({ q: '😀😀😀' }, 'q', { maxLength: 2, required: true }))).toBe('q');
  });

  it('reads_an_opaque_string_without_a_length_rule', () => {
    expect(readOpaqueStringField({ u: ' https://x ' }, 'u')).toBe('https://x');
    expect(readOpaqueStringField({}, 'u')).toBeUndefined();
    expect(readOpaqueStringField({ u: '' }, 'u')).toBeUndefined();
    expect(fieldOf(() => readOpaqueStringField({ u: 1 }, 'u'))).toBe('u');
  });

  it('reads_choices_with_a_fallback_and_rejects_strangers', () => {
    expect(readChoiceField({}, 'c', ['a', 'b'], 'a')).toBe('a');
    expect(readChoiceField({ c: 'b' }, 'c', ['a', 'b'], 'a')).toBe('b');
    expect(fieldOf(() => readChoiceField({ c: 'z' }, 'c', ['a', 'b'], 'a'))).toBe('c');
    expect(fieldOf(() => readChoiceField({ c: 1 }, 'c', ['a', 'b'], 'a'))).toBe('c');
  });

  it('treats_all_as_no_filter_for_optional_choices', () => {
    expect(readOptionalChoiceField({}, 'c', ['a'])).toBeUndefined();
    expect(readOptionalChoiceField({ c: 'all' }, 'c', ['a'])).toBeUndefined();
    expect(readOptionalChoiceField({ c: 'a' }, 'c', ['a'])).toBe('a');
    expect(fieldOf(() => readOptionalChoiceField({ c: 'b' }, 'c', ['a']))).toBe('c');
  });

  it('reads_strict_booleans', () => {
    expect(readBooleanField({}, 'b', true)).toBe(true);
    expect(readBooleanField({ b: false }, 'b', true)).toBe(false);
    for (const value of ['true', 0, 1]) expect(fieldOf(() => readBooleanField({ b: value }, 'b', true))).toBe('b');
  });

  it('reads_strict_integers_and_can_clamp', () => {
    const options = { min: 1, max: 10, fallback: 5 };
    expect(readIntegerField({}, 'n', options)).toBe(5);
    expect(readIntegerField({ n: 10 }, 'n', options)).toBe(10);
    for (const value of [0, 1.5, '3', NaN, 11]) expect(fieldOf(() => readIntegerField({ n: value }, 'n', options))).toBe('n');
    expect(readIntegerField({ n: 99 }, 'n', { ...options, shouldClampToMax: true })).toBe(10);
    expect(fieldOf(() => readIntegerField({ n: 0 }, 'n', { ...options, shouldClampToMax: true }))).toBe('n');
  });

  it('reads_an_optional_finite_number_in_range', () => {
    const range = { min: 0, max: 5 };
    expect(readOptionalNumberField({}, 'x', range)).toBeUndefined();
    expect(readOptionalNumberField({ x: 2.5 }, 'x', range)).toBe(2.5);
    for (const value of ['1', NaN, Infinity, -1, 6]) {
      expect(fieldOf(() => readOptionalNumberField({ x: value }, 'x', range))).toBe('x');
    }
  });
});

describe('response readers', () => {
  it('parses_a_json_object_and_rejects_everything_else_as_an_invalid_provider_response', () => {
    expect(parseJsonRecord('{"a":1}', 'the answer')).toEqual({ a: 1 });
    for (const body of ['', 'nope', '[]', '3', 'null']) {
      const error = catchError(() => parseJsonRecord(body, 'the answer'));
      expect((error as AdapterContractError).code).toBe('invalid_provider_response');
    }
  });

  it('picks_typed_values_and_returns_null_for_anything_else', () => {
    const record = { s: 'x', e: '', n: 3, nan: NaN, o: { a: 1 }, l: [1], i: 7, t: 'id' };
    expect(pickString(record, 's')).toBe('x');
    expect(pickString(record, 'e')).toBeNull();
    expect(pickString(record, 'n')).toBeNull();
    expect(pickNumber(record, 'n')).toBe(3);
    expect(pickNumber(record, 'nan')).toBeNull();
    expect(pickNumber(record, 's')).toBeNull();
    expect(pickRecord(record, 'o')).toEqual({ a: 1 });
    expect(pickRecord(record, 'l')).toBeNull();
    expect(pickArray(record, 'l')).toEqual([1]);
    expect(pickArray(record, 'o')).toBeNull();
    expect(pickIdentifier(record, 'i')).toBe('7');
    expect(pickIdentifier(record, 't')).toBe('id');
    expect(pickIdentifier(record, 'e')).toBeNull();
    expect(pickIdentifier(record, 'missing')).toBeNull();
  });
});
