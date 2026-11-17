import { describe, expect, it } from 'vitest';
import { arkImageAdapter } from '@/lib/media/adapters/ark-image';
import { AdapterContractError, RemoteUrlRejectedError } from '@/lib/media/errors';
import { catchError, jsonResponse, makeContext, makeDataUri, parseBody, SECRET } from './helpers';

const CONTEXT = makeContext();

function build(raw: unknown, ctx = CONTEXT) {
  const input = arkImageAdapter.normalize(raw, ctx);
  return { input, request: arkImageAdapter.buildRequest(input, ctx) };
}

describe('ark-seedream request', () => {
  it('posts_the_documented_endpoint_with_a_bearer_key', () => {
    const { request } = build({ prompt: 'a red fox' });
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/api/v3/images/generations');
    expect(request.headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(request.headers['Content-Type']).toBe('application/json');
  });

  it('sends_exactly_six_fields_with_n_one_and_url_format', () => {
    const body = parseBody(build({ prompt: 'a red fox' }).request);
    expect(Object.keys(body).sort()).toEqual(
      ['model', 'n', 'prompt', 'response_format', 'size', 'watermark'].sort(),
    );
    expect(body).toEqual({
      model: 'doubao-seedream-5-0-260128',
      prompt: 'a red fox',
      size: '2048x2048',
      n: 1,
      response_format: 'url',
      watermark: true,
    });
  });

  it('adds_the_reference_as_a_singular_image_string_never_image_urls', () => {
    const reference = makeDataUri('image/png');
    const body = parseBody(build({ prompt: 'x', referenceImage: reference }).request);
    expect(body.image).toBe(reference);
    expect(body).not.toHaveProperty('image_urls');
    expect(Object.keys(body)).toHaveLength(7);
  });

  it('accepts_a_public_https_reference_url', () => {
    const body = parseBody(
      build({ prompt: 'x', referenceImage: 'https://cdn.example.com/a.png' }).request,
    );
    expect(body.image).toBe('https://cdn.example.com/a.png');
  });

  it('uses_the_instance_default_model_and_lets_a_call_override_it', () => {
    const ctx = makeContext({ params: { defaultModel: 'doubao-seedream-4-0-250828' } });
    expect(build({ prompt: 'x' }, ctx).input.model).toBe('doubao-seedream-4-0-250828');
    expect(build({ prompt: 'x', model: 'ep-20260101-abc' }, ctx).input.model).toBe('ep-20260101-abc');
  });

  it('honours_size_and_watermark_choices', () => {
    const body = parseBody(build({ prompt: 'x', size: '720x1280', watermark: false }).request);
    expect(body.size).toBe('720x1280');
    expect(body.watermark).toBe(false);
  });

  it('serves_a_request_that_names_no_model', () => {
    const { input } = build({ prompt: 'x' });
    expect(arkImageAdapter.supports(input, CONTEXT)).toBe(true);
  });
});

describe('ark-seedream supports (RT-8): the request model is the instance model', () => {
  const OTHER_MODEL = 'doubao-seedream-4-0-250828';

  function supported(raw: unknown, ctx = CONTEXT): boolean {
    return arkImageAdapter.supports(arkImageAdapter.normalize(raw, ctx), ctx);
  }

  it('refuses_a_model_other_than_the_default_one_of_an_unconfigured_instance', () => {
    expect(supported({ prompt: 'x', model: 'ep-20260101-abc' })).toBe(false);
    expect(supported({ prompt: 'x', model: OTHER_MODEL })).toBe(false);
  });

  it('serves_the_default_model_when_it_is_named_outright', () => {
    expect(supported({ prompt: 'x', model: 'doubao-seedream-5-0-260128' })).toBe(true);
  });

  it('judges_against_the_model_the_instance_is_configured_for', () => {
    const ctx = makeContext({ params: { defaultModel: OTHER_MODEL } });
    expect(supported({ prompt: 'x' }, ctx)).toBe(true);
    expect(supported({ prompt: 'x', model: OTHER_MODEL }, ctx)).toBe(true);
    expect(supported({ prompt: 'x', model: 'doubao-seedream-5-0-260128' }, ctx)).toBe(false);
  });

  it.each([
    ['an_empty_string', ''],
    ['a_number', 42],
    ['null', null],
  ])('reads_%s_as_no_configured_model_the_same_way_normalize_does', (_name, defaultModel) => {
    const ctx = makeContext({ params: { defaultModel } });
    expect(build({ prompt: 'x' }, ctx).input.model).toBe('doubao-seedream-5-0-260128');
    expect(supported({ prompt: 'x' }, ctx)).toBe(true);
    expect(supported({ prompt: 'x', model: OTHER_MODEL }, ctx)).toBe(false);
  });
});

describe('ark-seedream normalize rejections', () => {
  const rejected: Array<[string, unknown, string]> = [
    ['a_missing_prompt', {}, 'prompt'],
    ['a_blank_prompt', { prompt: '   ' }, 'prompt'],
    ['an_over_long_prompt', { prompt: 'a'.repeat(2001) }, 'prompt'],
    ['a_non_string_prompt', { prompt: 42 }, 'prompt'],
    ['an_unknown_size', { prompt: 'x', size: '9999x9999' }, 'size'],
    ['a_non_boolean_watermark', { prompt: 'x', watermark: 'yes' }, 'watermark'],
    ['a_malformed_model', { prompt: 'x', model: 'bad model!' }, 'model'],
    ['a_relative_reference', { prompt: 'x', referenceImage: '/api/v1/media/assets/abc' }, 'referenceImage'],
    ['a_non_object_body', 'prompt', 'body'],
  ];

  it.each(rejected)('rejects_%s', (_name, raw, field) => {
    const error = catchError(() => arkImageAdapter.normalize(raw, CONTEXT));
    expect(error).toBeInstanceOf(AdapterContractError);
    expect((error as AdapterContractError).code).toBe('invalid_request');
    expect((error as AdapterContractError).field).toBe(field);
  });

  it('accepts_a_prompt_of_exactly_2000_characters_counted_as_code_points', () => {
    expect(arkImageAdapter.normalize({ prompt: '😀'.repeat(2000) }, CONTEXT).prompt).toHaveLength(4000);
    expect(() => arkImageAdapter.normalize({ prompt: '😀'.repeat(2001) }, CONTEXT)).toThrow();
  });

  it('refuses_a_reference_url_that_points_into_the_private_network', () => {
    const error = catchError(() =>
      arkImageAdapter.normalize({ prompt: 'x', referenceImage: 'http://169.254.169.254/latest' }, CONTEXT),
    );
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect((error as RemoteUrlRejectedError).field).toBe('referenceImage');
  });

  it('refuses_a_data_uri_whose_bytes_are_not_the_declared_image', () => {
    const lying = `data:image/png;base64,${Buffer.from('not a png at all').toString('base64')}`;
    expect(() => arkImageAdapter.normalize({ prompt: 'x', referenceImage: lying }, CONTEXT)).toThrow(
      AdapterContractError,
    );
  });
});

describe('ark-seedream response', () => {
  it('reads_the_first_data_url_from_a_realistic_answer', () => {
    const answer = {
      model: 'doubao-seedream-5-0-260128',
      created: 1_700_000_000,
      data: [{ url: 'https://ark-content.example.com/img/1.png?X-Signature=abc', size: '2048x2048' }],
      usage: { generated_images: 1, output_tokens: 16384, total_tokens: 16384 },
    };
    const { input } = build({ prompt: 'x' });
    expect(arkImageAdapter.interpretResponse(jsonResponse(answer), input, CONTEXT)).toEqual({
      url: 'https://ark-content.example.com/img/1.png?X-Signature=abc',
    });
  });

  const malformed: Array<[string, string]> = [
    ['an_empty_data_list', JSON.stringify({ data: [] })],
    ['a_missing_data_list', JSON.stringify({ model: 'x' })],
    ['an_entry_without_a_url', JSON.stringify({ data: [{ size: '1024x1024' }] })],
    ['an_empty_url', JSON.stringify({ data: [{ url: '' }] })],
    ['a_body_that_is_not_json', '<html>bad gateway</html>'],
    ['a_json_array', '[]'],
  ];

  it.each(malformed)('rejects_%s_as_an_invalid_provider_response', (_name, body) => {
    const { input } = build({ prompt: 'x' });
    const error = catchError(() =>
      arkImageAdapter.interpretResponse({ status: 200, headers: {}, body }, input, CONTEXT),
    );
    expect(error).toBeInstanceOf(AdapterContractError);
    expect((error as AdapterContractError).code).toBe('invalid_provider_response');
  });

  it('never_puts_the_secret_or_the_body_in_an_error_message', () => {
    const { input } = build({ prompt: 'x' });
    const body = `{"leak":"${SECRET}"`;
    const error = catchError(() =>
      arkImageAdapter.interpretResponse({ status: 200, headers: {}, body }, input, CONTEXT),
    );
    expect((error as Error).message).not.toContain(SECRET);
  });
});
