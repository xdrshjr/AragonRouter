import { describe, expect, it } from 'vitest';
import {
  arkVideoAdapter,
  buildVideoCreateBody,
  findSpecMismatch,
  findUnsupportedVideoField,
  isValidTaskId,
} from '@/lib/media/adapters/ark-video';
import {
  customModelSpec,
  DEFAULT_VIDEO_MODEL,
  findVideoModelSpec,
  instanceVideoModels,
  isValidCustomModel,
  resolveDefaultVideoModelId,
  validateCustomModel,
  VIDEO_MODEL_IDS,
  VIDEO_MODEL_SPECS,
} from '@/lib/media/adapters/ark-video-specs';
import type { VideoGenerationInput } from '@/lib/media/adapters/types';
import { limitsFor } from '@/lib/media/limits';
import {
  AdapterContractError,
  ProviderValidationError,
  RemoteUrlRejectedError,
} from '@/lib/media/errors';
import {
  catchError,
  jsonResponse,
  makeContext,
  makeDataUri,
  makeSizedDataUri,
  parseBody,
  SECRET,
  textResponse,
} from './helpers';

const CONTEXT = makeContext();
const FRAME_A = 'https://cdn.example.com/a.png';
const FRAME_B = 'https://cdn.example.com/b.png';

function normalize(raw: Record<string, unknown>, ctx = CONTEXT): VideoGenerationInput {
  return arkVideoAdapter.normalize({ prompt: 'a calm sea', ...raw }, ctx);
}

function createBody(raw: Record<string, unknown>, ctx = CONTEXT): Record<string, unknown> {
  const input = normalize(raw, ctx);
  return parseBody(arkVideoAdapter.buildRequest(input, ctx));
}

function customContext(profile: string, extra: Record<string, unknown> = {}) {
  return makeContext({
    params: { defaultModel: 'custom', customModel: 'doubao-seedance-9-9-test', customProfile: profile, ...extra },
  });
}

describe('seedance profile table (spec 4.2.1)', () => {
  it('lists_the_three_built_in_models_verbatim', () => {
    expect(
      VIDEO_MODEL_SPECS.map((spec) => ({
        id: spec.id,
        profile: spec.profile,
        modes: spec.modes,
        resolutions: spec.resolutions,
        maxRefImages: spec.maxRefImages,
        supportsLastFrame: spec.supportsLastFrame,
        supportsCameraFixed: spec.supportsCameraFixed,
      })),
    ).toEqual([
      {
        id: 'doubao-seedance-2-0-260128',
        profile: 'seedance_2',
        modes: ['description', 'keyframe', 'reference'],
        resolutions: ['480p', '720p', '1080p'],
        maxRefImages: 4,
        supportsLastFrame: true,
        supportsCameraFixed: false,
      },
      {
        id: 'doubao-seedance-2-0-fast-260128',
        profile: 'seedance_2_fast',
        modes: ['description', 'keyframe', 'reference'],
        resolutions: ['480p', '720p'],
        maxRefImages: 4,
        supportsLastFrame: true,
        supportsCameraFixed: false,
      },
      {
        id: 'doubao-seedance-2-0-mini-260615',
        profile: 'seedance_2_mini',
        modes: ['description', 'keyframe', 'reference'],
        resolutions: ['480p', '720p'],
        maxRefImages: 4,
        supportsLastFrame: true,
        supportsCameraFixed: false,
      },
    ]);
    expect(DEFAULT_VIDEO_MODEL).toBe('doubao-seedance-2-0-260128');
    expect(VIDEO_MODEL_IDS).toEqual(VIDEO_MODEL_SPECS.map((spec) => spec.id));
  });

  it('is_the_one_table_the_adapter_and_limits_for_both_read', () => {
    const provider = { preset: 'ark-seedance', params: {} };
    const models = limitsFor('ai_video', [provider]).models as typeof VIDEO_MODEL_SPECS;
    expect(models).toEqual(VIDEO_MODEL_SPECS);
    for (const spec of models) {
      const ctx = makeContext();
      expect(findVideoModelSpec(ctx.params, spec.id)).toEqual(spec);
      for (const resolution of ['480p', '720p', '1080p'] as const) {
        const input = normalize({ model: spec.id, resolution });
        expect(arkVideoAdapter.supports(input, ctx)).toBe(spec.resolutions.includes(resolution));
      }
    }
  });

  it('adds_an_instances_custom_model_to_limits_and_to_what_that_instance_supports', () => {
    const params = { defaultModel: 'custom', customModel: 'ep-20260101-abcde', customProfile: 'first_frame' };
    const models = limitsFor('ai_video', [{ preset: 'ark-seedance', params }]).models as Array<{ id: string }>;
    expect(models.map((model) => model.id)).toEqual([...VIDEO_MODEL_IDS, 'ep-20260101-abcde']);
    const ctx = makeContext({ params });
    expect(arkVideoAdapter.supports(normalize({ model: 'ep-20260101-abcde' }, ctx), ctx)).toBe(true);
    expect(arkVideoAdapter.supports(normalize({ model: 'ep-20260101-abcde' }), CONTEXT)).toBe(false);
  });

  it('ignores_a_custom_draft_while_a_built_in_model_is_the_default', () => {
    const params = { defaultModel: DEFAULT_VIDEO_MODEL, customModel: 'ep-draft', customProfile: 'seedance_2' };
    expect(instanceVideoModels(params)).toHaveLength(VIDEO_MODEL_SPECS.length);
    expect(resolveDefaultVideoModelId(params)).toBe(DEFAULT_VIDEO_MODEL);
  });

  it('resolves_the_default_model_of_a_custom_instance', () => {
    expect(resolveDefaultVideoModelId(customContext('text_only').params)).toBe('doubao-seedance-9-9-test');
    expect(resolveDefaultVideoModelId({ defaultModel: 'doubao-seedance-2-0-fast-260128' })).toBe(
      'doubao-seedance-2-0-fast-260128',
    );
    expect(resolveDefaultVideoModelId({})).toBe(DEFAULT_VIDEO_MODEL);
  });
});

describe('custom model ids', () => {
  const accepted = [
    'doubao-seedance-1-0-pro-250528',
    'doubao-seedance-x',
    'ep-20260101123456-abcde',
    'ep-a',
    `ep-${'a'.repeat(125)}`,
    '  ep-trimmed  ',
  ];
  const rejected = [
    '',
    '   ',
    'doubao-seedance-',
    'ep-',
    'gpt-4',
    'doubao-seedream-5-0',
    'Ep-123',
    'ep-has space',
    'ep-a/b',
    'ep-../x',
    'ep-中文',
    `ep-${'a'.repeat(126)}`,
  ];

  it.each(accepted)('accepts_%s', (id) => {
    expect(isValidCustomModel(id)).toBe(true);
    expect(validateCustomModel(id)).toBe(id.trim());
  });

  it.each(rejected)('rejects_%j', (id) => {
    expect(isValidCustomModel(id)).toBe(false);
    const error = catchError(() => validateCustomModel(id));
    expect(error).toBeInstanceOf(ProviderValidationError);
    expect((error as ProviderValidationError).field).toBe('customModel');
  });

  it('rejects_a_non_string', () => {
    expect(isValidCustomModel(42)).toBe(false);
    expect(() => validateCustomModel(undefined)).toThrow(ProviderValidationError);
  });

  it('gives_a_custom_model_only_the_capabilities_of_its_profile', () => {
    const textOnly = customModelSpec('ep-x', 'text_only');
    expect(textOnly).toMatchObject({ modes: ['description'], resolutions: ['720p'], maxRefImages: 0 });
    expect(textOnly.supportsLastFrame).toBe(false);
    const firstFrame = customModelSpec('ep-x', 'first_frame');
    expect(firstFrame.modes).toEqual(['description', 'keyframe']);
    expect(firstFrame.supportsLastFrame).toBe(false);
    const full = customModelSpec('ep-x', 'seedance_2');
    expect(full.modes).toEqual(['description', 'keyframe', 'reference']);
    expect(full).toMatchObject({ maxRefImages: 4, supportsLastFrame: true, supportsCameraFixed: false });
  });

  it('rejects_an_unknown_custom_profile', () => {
    const error = catchError(() => customModelSpec('ep-x', 'turbo'));
    expect((error as ProviderValidationError).field).toBe('customProfile');
  });
});

describe('seedance create body', () => {
  it('has_the_documented_shape_for_a_text_only_request', () => {
    const request = arkVideoAdapter.buildRequest(normalize({}), CONTEXT);
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/api/v3/contents/generations/tasks');
    expect(request.headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(parseBody(request)).toEqual({
      model: 'doubao-seedance-2-0-260128',
      content: [{ type: 'text', text: 'a calm sea' }],
      duration: 5,
      ratio: '16:9',
      resolution: '720p',
      watermark: false,
      generate_audio: false,
    });
  });

  it('uses_adaptive_ratio_when_a_picture_is_given_outside_reference_mode', () => {
    const body = createBody({ mode: 'keyframe', firstFrameUrl: FRAME_A, aspectRatio: '9:16' });
    expect(body.ratio).toBe('adaptive');
    const descriptionWithImage = createBody({ referenceImageUrls: [FRAME_A], aspectRatio: '1:1' });
    expect(descriptionWithImage.ratio).toBe('adaptive');
  });

  it('keeps_the_requested_ratio_in_reference_mode_and_without_pictures', () => {
    expect(createBody({ mode: 'reference', referenceImageUrls: [FRAME_A], aspectRatio: '9:16' }).ratio).toBe(
      '9:16',
    );
    expect(createBody({ aspectRatio: '1:1' }).ratio).toBe('1:1');
  });

  it('labels_keyframes_first_and_last_even_when_both_use_the_same_address', () => {
    const body = createBody({ mode: 'keyframe', firstFrameUrl: FRAME_A, lastFrameUrl: FRAME_A });
    expect(body.content).toEqual([
      { type: 'text', text: 'a calm sea' },
      { type: 'image_url', image_url: { url: FRAME_A }, role: 'first_frame' },
      { type: 'image_url', image_url: { url: FRAME_A }, role: 'last_frame' },
    ]);
  });

  it('labels_reference_images_with_the_reference_role', () => {
    const body = createBody({ mode: 'reference', referenceImageUrls: [FRAME_A, FRAME_B] });
    expect((body.content as Array<{ role?: string }>).slice(1).map((part) => part.role)).toEqual([
      'reference_image',
      'reference_image',
    ]);
  });

  it('treats_description_with_two_images_as_a_keyframe_pair_in_order', () => {
    const input = normalize({ referenceImageUrls: [FRAME_A, FRAME_B] });
    expect(input).toMatchObject({ mode: 'keyframe', firstFrameUrl: FRAME_A, lastFrameUrl: FRAME_B });
    expect(input.referenceImageUrls).toBeUndefined();
  });

  it('removes_duplicate_reference_urls_keeping_the_first_occurrence', () => {
    const input = normalize({ mode: 'reference', referenceImageUrls: [FRAME_A, FRAME_B, FRAME_A] });
    expect(input.referenceImageUrls).toEqual([FRAME_A, FRAME_B]);
  });

  it('sends_generate_audio_false_only_for_seedance_2_profiles', () => {
    for (const spec of VIDEO_MODEL_SPECS) {
      expect(createBody({ model: spec.id }).generate_audio).toBe(false);
    }
    expect(createBody({}, customContext('seedance_2')).generate_audio).toBe(false);
    expect(createBody({}, customContext('text_only'))).not.toHaveProperty('generate_audio');
    expect(createBody({}, customContext('first_frame'))).not.toHaveProperty('generate_audio');
  });

  it('sends_camera_fixed_only_when_requested_and_supported', () => {
    const input = normalize({ cameraFixed: true });
    const supported = { ...VIDEO_MODEL_SPECS[0]!, supportsCameraFixed: true };
    expect(buildVideoCreateBody(input, supported).camera_fixed).toBe(true);
    expect(buildVideoCreateBody({ ...input, cameraFixed: false }, supported)).not.toHaveProperty(
      'camera_fixed',
    );
    expect(buildVideoCreateBody(input, VIDEO_MODEL_SPECS[0]!)).not.toHaveProperty('camera_fixed');
  });

  it('is_refused_by_supports_when_camera_fixed_is_asked_of_a_model_that_cannot', () => {
    const input = normalize({ cameraFixed: true });
    expect(arkVideoAdapter.supports(input, CONTEXT)).toBe(false);
    expect(findUnsupportedVideoField(input, CONTEXT.params)).toBe('cameraFixed');
  });

  it('refuses_to_build_a_request_for_a_model_the_instance_does_not_offer', () => {
    const input = normalize({ model: 'ep-not-configured' });
    const error = catchError(() => arkVideoAdapter.buildRequest(input, CONTEXT));
    expect((error as AdapterContractError).field).toBe('model');
  });
});

describe('seedance normalize', () => {
  it('applies_the_documented_defaults', () => {
    expect(normalize({})).toEqual({
      prompt: 'a calm sea',
      model: DEFAULT_VIDEO_MODEL,
      mode: 'description',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      watermark: false,
      cameraFixed: false,
    });
  });

  const rejected: Array<[string, Record<string, unknown>, string]> = [
    ['a_duration_below_4', { duration: 3 }, 'duration'],
    ['a_duration_above_12', { duration: 13 }, 'duration'],
    ['a_fractional_duration', { duration: 5.5 }, 'duration'],
    ['a_string_duration', { duration: '5' }, 'duration'],
    ['an_unknown_ratio', { aspectRatio: '4:3' }, 'aspectRatio'],
    ['an_unknown_resolution', { resolution: '4k' }, 'resolution'],
    ['an_unknown_mode', { mode: 'storyboard' }, 'mode'],
    ['a_blank_prompt', { prompt: ' ' }, 'prompt'],
    ['an_over_long_prompt', { prompt: 'x'.repeat(2001) }, 'prompt'],
    ['keyframe_without_a_first_frame', { mode: 'keyframe' }, 'firstFrameUrl'],
    ['keyframe_with_reference_images', { mode: 'keyframe', firstFrameUrl: FRAME_A, referenceImageUrls: [FRAME_B] }, 'referenceImageUrls'],
    ['a_first_frame_outside_keyframe_mode', { firstFrameUrl: FRAME_A }, 'firstFrameUrl'],
    ['a_last_frame_in_reference_mode', { mode: 'reference', lastFrameUrl: FRAME_A, referenceImageUrls: [FRAME_B] }, 'lastFrameUrl'],
    ['reference_mode_without_images', { mode: 'reference' }, 'referenceImageUrls'],
    ['reference_mode_with_five_images', { mode: 'reference', referenceImageUrls: Array.from({ length: 5 }, (_unused, index) => `https://cdn.example.com/${index}.png`) }, 'referenceImageUrls'],
    ['description_with_three_images', { referenceImageUrls: [FRAME_A, FRAME_B, 'https://cdn.example.com/c.png'] }, 'referenceImageUrls'],
    ['more_than_eight_images', { mode: 'reference', referenceImageUrls: Array.from({ length: 9 }, (_unused, index) => `https://cdn.example.com/${index}.png`) }, 'referenceImageUrls'],
    ['a_non_array_image_list', { referenceImageUrls: FRAME_A }, 'referenceImageUrls'],
  ];

  it.each(rejected)('rejects_%s', (_name, raw, field) => {
    const error = catchError(() => normalize(raw));
    expect(error).toBeInstanceOf(AdapterContractError);
    expect((error as AdapterContractError).code).toBe('invalid_request');
    expect((error as AdapterContractError).field).toBe(field);
  });

  it('names_only_the_field_in_a_message_never_the_user_content', () => {
    const error = catchError(() => normalize({ prompt: 'secret story', duration: 99 }));
    expect((error as Error).message).not.toContain('secret story');
  });
});

describe('seedance supports', () => {
  it('rejects_a_mode_resolution_or_image_count_the_model_cannot_serve', () => {
    const textOnly = customContext('text_only');
    expect(arkVideoAdapter.supports(normalize({ mode: 'keyframe', firstFrameUrl: FRAME_A }, textOnly), textOnly)).toBe(false);
    expect(findUnsupportedVideoField(normalize({ mode: 'keyframe', firstFrameUrl: FRAME_A }, textOnly), textOnly.params)).toBe('mode');
    expect(findUnsupportedVideoField(normalize({ resolution: '1080p' }, textOnly), textOnly.params)).toBe('resolution');
    const firstFrame = customContext('first_frame');
    const withLast = normalize({ mode: 'keyframe', firstFrameUrl: FRAME_A, lastFrameUrl: FRAME_B }, firstFrame);
    expect(findUnsupportedVideoField(withLast, firstFrame.params)).toBe('lastFrameUrl');
    const fast = normalize({ model: 'doubao-seedance-2-0-fast-260128', resolution: '1080p' });
    expect(findUnsupportedVideoField(fast, {})).toBe('resolution');
  });

  it('judges_the_reference_count_against_the_model_limit', () => {
    const spec = { ...customModelSpec('ep-x', 'seedance_2'), maxRefImages: 2 };
    const three = normalize({ mode: 'reference', referenceImageUrls: [FRAME_A, FRAME_B, 'https://cdn.example.com/c.png'] });
    expect(findSpecMismatch(three, spec)).toBe('referenceImageUrls');
    expect(findSpecMismatch(three, VIDEO_MODEL_SPECS[0]!)).toBeNull();
  });

  it('names_model_when_the_instance_does_not_offer_it', () => {
    expect(findUnsupportedVideoField(normalize({ model: 'ep-elsewhere' }), {})).toBe('model');
  });
});

describe('seedance reference images are guarded (L-5)', () => {
  const hostile = [
    'http://169.254.169.254/latest/meta-data',
    'http://127.0.0.1:8080/x.png',
    'http://localhost/x.png',
    'http://[::1]/x.png',
    'http://[::ffff:127.0.0.1]/x.png',
    'http://0x7f.1/x.png',
    'http://10.0.0.5/x.png',
    'https://user:pass@cdn.example.com/x.png',
  ];

  it.each(hostile)('refuses_%s_as_a_first_frame', (url) => {
    const error = catchError(() => normalize({ mode: 'keyframe', firstFrameUrl: url }));
    expect(error).toBeInstanceOf(RemoteUrlRejectedError);
    expect((error as RemoteUrlRejectedError).field).toBe('firstFrameUrl');
    expect((error as RemoteUrlRejectedError).source).toBe('client');
  });

  it('refuses_a_hostile_last_frame_and_a_hostile_entry_of_the_reference_list', () => {
    const last = catchError(() =>
      normalize({ mode: 'keyframe', firstFrameUrl: FRAME_A, lastFrameUrl: 'http://169.254.169.254/' }),
    );
    expect((last as RemoteUrlRejectedError).field).toBe('lastFrameUrl');
    const list = catchError(() =>
      normalize({ mode: 'reference', referenceImageUrls: [FRAME_A, 'http://127.0.0.1/y.png'] }),
    );
    expect((list as RemoteUrlRejectedError).field).toBe('referenceImageUrls');
  });

  it('accepts_valid_data_uris_and_rejects_mislabelled_or_oversized_ones', () => {
    expect(normalize({ mode: 'keyframe', firstFrameUrl: makeDataUri('image/jpeg') }).firstFrameUrl).toBeDefined();
    expect(normalize({ mode: 'keyframe', firstFrameUrl: makeDataUri('image/webp') }).firstFrameUrl).toBeDefined();
    const mislabelled = makeDataUri('image/png').replace('image/png', 'image/jpeg');
    expect(() => normalize({ mode: 'keyframe', firstFrameUrl: mislabelled })).toThrow(AdapterContractError);
    const oversized = makeSizedDataUri('image/png', 30_000_000);
    expect(() => normalize({ mode: 'keyframe', firstFrameUrl: oversized })).toThrow(AdapterContractError);
    const justUnder = makeSizedDataUri('image/png', 29_999_999);
    expect(normalize({ mode: 'keyframe', firstFrameUrl: justUnder }).firstFrameUrl).toBe(justUnder);
  });

  it('rejects_svg_and_other_schemes', () => {
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
    expect(() => normalize({ mode: 'keyframe', firstFrameUrl: svg })).toThrow(AdapterContractError);
    expect(() => normalize({ mode: 'keyframe', firstFrameUrl: 'ftp://cdn.example.com/a.png' })).toThrow(
      AdapterContractError,
    );
    expect(() => normalize({ mode: 'keyframe', firstFrameUrl: 'file:///etc/passwd' })).toThrow(
      AdapterContractError,
    );
  });
});

describe('seedance create response', () => {
  it('reads_the_top_level_id_of_a_realistic_answer', () => {
    const input = normalize({});
    const answer = { id: 'cgt-20260301120000-x7k2m' };
    expect(arkVideoAdapter.interpretResponse(jsonResponse(answer), input, CONTEXT)).toEqual({
      taskId: 'cgt-20260301120000-x7k2m',
    });
  });

  const bad = [
    ['a_missing_id', {}],
    ['an_id_with_a_space', { id: 'cgt 123' }],
    ['an_id_with_a_slash', { id: '../tasks' }],
    ['an_id_that_is_too_long', { id: 'a'.repeat(129) }],
    ['a_numeric_id', { id: 12345 }],
  ] as const;

  it.each(bad)('rejects_%s_as_an_invalid_provider_response', (_name, answer) => {
    const error = catchError(() =>
      arkVideoAdapter.interpretResponse(jsonResponse(answer), normalize({}), CONTEXT),
    );
    expect((error as AdapterContractError).code).toBe('invalid_provider_response');
  });

  it('validates_task_ids_against_the_documented_pattern', () => {
    expect(isValidTaskId('a'.repeat(128))).toBe(true);
    expect(isValidTaskId('abc_DEF-123')).toBe(true);
    expect(isValidTaskId('')).toBe(false);
    expect(isValidTaskId('a'.repeat(129))).toBe(false);
  });
});

describe('seedance polling', () => {
  const poll = (body: unknown) => arkVideoAdapter.interpretPoll!(jsonResponse(body), CONTEXT);

  it('builds_the_status_request_for_one_task', () => {
    const request = arkVideoAdapter.buildPoll!('cgt-1', CONTEXT);
    expect(request).toMatchObject({
      method: 'GET',
      path: '/api/v3/contents/generations/tasks/cgt-1',
    });
    expect(request.headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(request.body).toBeUndefined();
  });

  it('refuses_to_build_a_status_path_from_a_malformed_stored_id', () => {
    expect(() => arkVideoAdapter.buildPoll!('../../admin', CONTEXT)).toThrow();
  });

  it('maps_queued_and_running_to_a_continuing_state', () => {
    expect(poll({ id: 't', status: 'queued' })).toEqual({ state: 'queued' });
    expect(poll({ id: 't', status: 'running' })).toEqual({ state: 'running' });
    expect(poll({ id: 't', status: 'RUNNING' })).toEqual({ state: 'running' });
  });

  it('returns_the_video_url_of_a_succeeded_task', () => {
    const answer = {
      id: 'cgt-1',
      status: 'succeeded',
      content: { video_url: 'https://ark-cdn.example.com/v/1.mp4?sig=abc' },
      usage: { completion_tokens: 108900 },
    };
    expect(poll(answer)).toEqual({
      state: 'succeeded',
      resultUrl: 'https://ark-cdn.example.com/v/1.mp4?sig=abc',
    });
  });

  it('treats_a_succeeded_task_without_a_usable_url_as_an_invalid_response', () => {
    for (const content of [undefined, {}, { video_url: '' }, { video_url: 'javascript:alert(1)' }]) {
      const error = catchError(() => poll({ status: 'succeeded', content }));
      expect((error as AdapterContractError).code).toBe('invalid_provider_response');
    }
  });

  it.each(['failed', 'cancelled', 'canceled', 'error'])('maps_%s_to_failed', (status) => {
    expect(poll({ status })).toEqual({ state: 'failed', message: 'the upstream task failed' });
  });

  it('adds_a_safe_upstream_error_code_to_the_failure_message_but_never_its_text', () => {
    const outcome = poll({ status: 'failed', error: { code: 'OutputVideoSensitiveContentDetected', message: 'user prompt leaked' } });
    expect(outcome).toEqual({
      state: 'failed',
      message: 'the upstream task failed (OutputVideoSensitiveContentDetected)',
    });
    const unsafe = poll({ status: 'failed', error: { code: 'has space; drop table' } });
    expect(unsafe).toEqual({ state: 'failed', message: 'the upstream task failed' });
  });

  it.each(['expired', 'timeout'])('maps_%s_to_expired', (status) => {
    expect(poll({ status })).toEqual({ state: 'expired' });
  });

  it('rejects_an_unknown_or_missing_status', () => {
    expect(() => poll({ status: 'exploding' })).toThrow(AdapterContractError);
    expect(() => poll({})).toThrow(AdapterContractError);
    expect(() => arkVideoAdapter.interpretPoll!(textResponse('nope'), CONTEXT)).toThrow(AdapterContractError);
  });
});
