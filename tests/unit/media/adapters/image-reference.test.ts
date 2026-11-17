import { describe, expect, it } from 'vitest';
import {
  MAX_REFERENCE_IMAGE_BYTES,
  validateImageReference,
} from '@/lib/media/adapters/image-reference';
import { AdapterContractError, RemoteUrlRejectedError } from '@/lib/media/errors';
import { catchError, makeDataUri, makeSizedDataUri } from './helpers';

describe('validateImageReference', () => {
  it('returns_a_public_http_or_https_url_unchanged', () => {
    expect(validateImageReference('https://cdn.example.com/a.png?x=1', 'referenceImage')).toBe(
      'https://cdn.example.com/a.png?x=1',
    );
    expect(validateImageReference('http://cdn.example.com/a.png', 'referenceImage')).toBe(
      'http://cdn.example.com/a.png',
    );
  });

  it.each(['image/png', 'image/jpeg', 'image/webp'] as const)('accepts_a_genuine_%s_data_uri', (mime) => {
    const uri = makeDataUri(mime);
    expect(validateImageReference(uri, 'referenceImage')).toBe(uri);
  });

  it('applies_the_ssrf_rules_with_the_client_source_and_the_field_name', () => {
    const error = catchError(() => validateImageReference('http://169.254.169.254/', 'lastFrameUrl'));
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect((error as RemoteUrlRejectedError).field).toBe('lastFrameUrl');
    expect((error as RemoteUrlRejectedError).source).toBe('client');
  });

  it('rejects_a_data_uri_whose_magic_bytes_do_not_match_its_declared_type', () => {
    for (const [declared, actual] of [
      ['image/png', 'image/jpeg'],
      ['image/jpeg', 'image/webp'],
      ['image/webp', 'image/png'],
    ] as const) {
      const lying = makeDataUri(actual).replace(actual, declared);
      expect(() => validateImageReference(lying, 'referenceImage')).toThrow(AdapterContractError);
    }
  });

  it('rejects_a_riff_container_that_is_not_webp', () => {
    const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(8)]);
    const uri = `data:image/webp;base64,${wav.toString('base64')}`;
    expect(() => validateImageReference(uri, 'referenceImage')).toThrow(AdapterContractError);
  });

  it('enforces_the_size_ceiling_by_decoded_bytes', () => {
    expect(MAX_REFERENCE_IMAGE_BYTES).toBe(30_000_000);
    expect(() => validateImageReference(makeSizedDataUri('image/png', MAX_REFERENCE_IMAGE_BYTES), 'x')).toThrow(
      AdapterContractError,
    );
    const justUnder = makeSizedDataUri('image/png', MAX_REFERENCE_IMAGE_BYTES - 1);
    expect(validateImageReference(justUnder, 'x')).toBe(justUnder);
  });

  const rejected: Array<[string, unknown]> = [
    ['an_empty_string', ''],
    ['undefined', undefined],
    ['a_number', 5],
    ['a_relative_path', '/api/v1/media/assets/abc'],
    ['a_bare_word', 'cat.png'],
    ['an_svg_data_uri', 'data:image/svg+xml;base64,PHN2Zy8+'],
    ['a_gif_data_uri', 'data:image/gif;base64,R0lGODlhAQABAAAAACw='],
    ['a_text_data_uri', 'data:text/plain;base64,aGVsbG8='],
    ['a_data_uri_without_base64', 'data:image/png,abc'],
    ['bad_base64_characters', 'data:image/png;base64,@@@@'],
    ['a_truncated_base64_length', 'data:image/png;base64,iVBORw0KGgo'],
    ['an_empty_payload', 'data:image/png;base64,'],
    ['a_file_url', 'file:///etc/passwd'],
  ];

  it.each(rejected)('rejects_%s_as_invalid_request_naming_the_field', (_name, value) => {
    const error = catchError(() => validateImageReference(value, 'referenceImageUrls'));
    expect(error).toBeInstanceOf(AdapterContractError);
    expect((error as AdapterContractError).code).toBe('invalid_request');
    expect((error as AdapterContractError).field).toBe('referenceImageUrls');
  });

  it('never_quotes_the_value_in_the_message', () => {
    const error = catchError(() => validateImageReference('data:image/png;base64,SECRETPAYLOAD!', 'x'));
    expect((error as Error).message).not.toContain('SECRETPAYLOAD');
  });
});
