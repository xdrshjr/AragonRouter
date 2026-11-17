import { describe, expect, it } from 'vitest';
import {
  getAudioSearchAdapter,
  getImageAdapter,
  getImageSearchAdapter,
  getSpeechAdapter,
  getVideoAdapter,
  getVideoSearchAdapter,
  listAdapterPresetIds,
} from '@/lib/media/adapters/registry';
import { ProviderValidationError } from '@/lib/media/errors';
import {
  authHeadersFor,
  getPreset,
  normalizePresetParams,
  PROVIDER_PRESETS,
  presetsFor,
  requirePreset,
} from '@/lib/media/presets';
import { CAPABILITY_IDS } from '@/lib/media/types';
import type { CapabilityId } from '@/lib/media/types';

const preset = (id: string) => requirePreset(id);

describe('the six preset declarations (spec 5.6)', () => {
  it('has_exactly_the_six_presets_in_capability_order', () => {
    expect(PROVIDER_PRESETS.map((entry) => [entry.id, entry.capabilityId])).toEqual([
      ['ark-seedream', 'ai_image'],
      ['ark-seedance', 'ai_video'],
      ['volcano-tts', 'tts'],
      ['unsplash', 'image_search'],
      ['pexels', 'video_search'],
      ['freesound', 'audio_search'],
    ]);
  });

  it('declares_the_default_hosts_the_spec_table_lists', () => {
    expect(PROVIDER_PRESETS.map((entry) => entry.defaultBaseUrl)).toEqual([
      'https://ark.cn-beijing.volces.com',
      'https://ark.cn-beijing.volces.com',
      'https://openspeech.bytedance.com',
      'https://api.unsplash.com',
      'https://api.pexels.com',
      'https://freesound.org/apiv2',
    ]);
  });

  it('declares_the_auth_style_and_verify_level_of_each_product', () => {
    expect(PROVIDER_PRESETS.map((entry) => [entry.id, entry.authStyle, entry.verifyLevel])).toEqual([
      ['ark-seedream', 'bearer', 'free'],
      ['ark-seedance', 'bearer', 'free'],
      ['volcano-tts', 'x-api-key', 'billed_minimal'],
      ['unsplash', 'client-id', 'free'],
      ['pexels', 'bare', 'free'],
      ['freesound', 'token', 'free'],
    ]);
  });

  it('lists_the_cdn_hosts_ingest_may_save_from_for_the_three_search_presets_only', () => {
    expect(preset('unsplash').assetHostSuffixes).toEqual(['images.unsplash.com', 'plus.unsplash.com']);
    expect(preset('pexels').assetHostSuffixes).toEqual(['videos.pexels.com', 'images.pexels.com']);
    expect(preset('freesound').assetHostSuffixes).toEqual(['freesound.org', 'cdn.freesound.org']);
    for (const id of ['ark-seedream', 'ark-seedance', 'volcano-tts']) {
      expect(preset(id).assetHostSuffixes).toEqual([]);
    }
  });

  it('gives_every_preset_a_unique_id_label_key_and_a_docs_link', () => {
    expect(new Set(PROVIDER_PRESETS.map((entry) => entry.id)).size).toBe(6);
    expect(new Set(PROVIDER_PRESETS.map((entry) => entry.labelKey)).size).toBe(6);
    for (const entry of PROVIDER_PRESETS) {
      expect(entry.labelKey).toMatch(/^[a-z][A-Za-z0-9]*$/);
      expect(entry.docsUrl).toMatch(/^https:\/\//);
      for (const field of entry.params) expect(field.labelKey).toMatch(/^[a-z][A-Za-z0-9]*$/);
    }
  });

  it('declares_the_form_fields_of_the_three_generation_presets', () => {
    expect(preset('ark-seedream').params.map((field) => field.name)).toEqual(['defaultModel']);
    expect(preset('ark-seedance').params.map((field) => field.name)).toEqual([
      'defaultModel',
      'customModel',
      'customProfile',
    ]);
    expect(preset('volcano-tts').params.map((field) => field.name)).toEqual(['resourceId', 'defaultVoice']);
    for (const id of ['unsplash', 'pexels', 'freesound']) expect(preset(id).params).toEqual([]);
  });

  it('declares_the_seedance_model_choices_and_the_tts_resource_choices', () => {
    const seedance = preset('ark-seedance').params;
    expect(seedance[0]?.choices).toEqual([
      'doubao-seedance-2-0-260128',
      'doubao-seedance-2-0-fast-260128',
      'doubao-seedance-2-0-mini-260615',
      'custom',
    ]);
    expect(seedance[0]?.default).toBe('doubao-seedance-2-0-260128');
    expect(seedance[1]?.requiredWhen).toEqual({ field: 'defaultModel', equals: 'custom' });
    expect(seedance[2]).toMatchObject({ choices: ['text_only', 'first_frame', 'seedance_2'], default: 'text_only' });
    expect(preset('volcano-tts').params[0]).toMatchObject({
      choices: ['seed-tts-2.0', 'seed-tts-1.0', 'seed-tts-1.0-concurr'],
      default: 'seed-tts-2.0',
      required: true,
    });
    expect(preset('ark-seedream').params[0]?.default).toBe('doubao-seedream-5-0-260128');
  });

  it('looks_presets_up_by_id_and_by_capability', () => {
    expect(getPreset('pexels')?.capabilityId).toBe('video_search');
    expect(getPreset('nope')).toBeUndefined();
    expect(() => requirePreset('nope')).toThrow(/unknown provider preset/);
    for (const capabilityId of CAPABILITY_IDS) {
      expect(presetsFor(capabilityId)).toHaveLength(1);
      expect(presetsFor(capabilityId)[0]?.capabilityId).toBe(capabilityId);
    }
    expect(presetsFor('nope' as CapabilityId)).toEqual([]);
  });
});

describe('probe recipes (spec 4.8)', () => {
  it('probes_unsplash_with_a_one_photo_search_where_403_means_rate_limited', () => {
    expect(preset('unsplash').probe).toEqual({
      kind: 'http',
      method: 'GET',
      path: '/search/photos',
      query: { query: 'nature', per_page: 1 },
      statusOutcomes: { 403: 'rate_limited' },
    });
  });

  it('probes_pexels_and_freesound_with_a_one_result_search', () => {
    expect(preset('pexels').probe).toEqual({
      kind: 'http',
      method: 'GET',
      path: '/videos/search',
      query: { query: 'nature', per_page: 1 },
    });
    expect(preset('freesound').probe).toEqual({
      kind: 'http',
      method: 'GET',
      path: '/search/text/',
      query: { query: 'rain', page_size: 1 },
    });
  });

  it('probes_seedance_by_listing_one_task_where_403_means_not_entitled', () => {
    expect(preset('ark-seedance').probe).toEqual({
      kind: 'http',
      method: 'GET',
      path: '/api/v3/contents/generations/tasks',
      query: { page_size: 1 },
      statusOutcomes: { 403: 'not_entitled' },
    });
  });

  it('probes_seedream_with_a_deliberately_invalid_body_that_a_valid_key_answers_400_or_422', () => {
    const probe = preset('ark-seedream').probe;
    expect(probe).toMatchObject({
      kind: 'http',
      method: 'POST',
      path: '/api/v3/images/generations',
      extraOkStatuses: [400, 422],
      statusOutcomes: { 403: 'not_entitled' },
    });
    expect(probe.kind === 'http' && JSON.parse(probe.body ?? 'null')).toEqual({
      model: 'doubao-seedream-5-0-260128',
      prompt: '',
    });
  });

  it('really_synthesises_one_character_for_the_billed_tts_probe', () => {
    expect(preset('volcano-tts').probe).toEqual({ kind: 'synthesis' });
    expect(preset('volcano-tts').verifyLevel).toBe('billed_minimal');
  });

  it('puts_every_http_probe_path_below_the_base_url_with_a_leading_slash', () => {
    for (const entry of PROVIDER_PRESETS) {
      if (entry.probe.kind === 'http') expect(entry.probe.path.startsWith('/')).toBe(true);
    }
  });
});

describe('authHeadersFor (the one place headers are shaped)', () => {
  const KEY = 'abc123';

  it.each([
    ['ark-seedream', { Authorization: 'Bearer abc123' }],
    ['ark-seedance', { Authorization: 'Bearer abc123' }],
    ['unsplash', { Authorization: 'Client-ID abc123', 'Accept-Version': 'v1' }],
    ['pexels', { Authorization: 'abc123' }],
    ['freesound', { Authorization: 'Token abc123' }],
    ['volcano-tts', { 'X-Api-Key': 'abc123', 'X-Api-Resource-Id': 'seed-tts-2.0' }],
  ])('shapes_the_headers_of_%s', (id, expected) => {
    expect(authHeadersFor(preset(id), KEY, {})).toEqual(expected);
  });

  it('takes_the_tts_resource_id_from_the_instance_params', () => {
    expect(authHeadersFor(preset('volcano-tts'), KEY, { resourceId: 'seed-tts-1.0' })).toEqual({
      'X-Api-Key': KEY,
      'X-Api-Resource-Id': 'seed-tts-1.0',
    });
  });

  it('never_adds_the_per_call_connect_id', () => {
    expect(authHeadersFor(preset('volcano-tts'), KEY)).not.toHaveProperty('X-Api-Connect-Id');
  });

  it('sends_the_pexels_key_bare_with_no_scheme_prefix', () => {
    expect(authHeadersFor(preset('pexels'), KEY).Authorization).toBe(KEY);
  });
});

describe('normalizePresetParams', () => {
  const seedance = preset('ark-seedance');
  const tts = preset('volcano-tts');

  it('fills_the_defaults_for_an_empty_form', () => {
    expect(normalizePresetParams(seedance, {})).toEqual({
      defaultModel: 'doubao-seedance-2-0-260128',
      customProfile: 'text_only',
    });
    expect(normalizePresetParams(tts, undefined)).toEqual({ resourceId: 'seed-tts-2.0' });
    expect(normalizePresetParams(preset('ark-seedream'), null)).toEqual({
      defaultModel: 'doubao-seedream-5-0-260128',
    });
  });

  it('drops_fields_the_preset_does_not_declare', () => {
    expect(normalizePresetParams(preset('unsplash'), { anything: 'x', apiKey: 'leak' })).toEqual({});
    expect(normalizePresetParams(tts, { resourceId: 'seed-tts-1.0', apiKey: 'leak', extra: 1 })).toEqual({
      resourceId: 'seed-tts-1.0',
    });
  });

  it('trims_values_and_treats_blank_as_absent', () => {
    expect(normalizePresetParams(tts, { resourceId: '  seed-tts-1.0  ', defaultVoice: '   ' })).toEqual({
      resourceId: 'seed-tts-1.0',
    });
  });

  it('requires_a_custom_model_only_when_the_default_model_is_custom', () => {
    expect(() => normalizePresetParams(seedance, { defaultModel: 'custom' })).toThrow(ProviderValidationError);
    const error = (() => {
      try {
        normalizePresetParams(seedance, { defaultModel: 'custom', customModel: '' });
      } catch (caught) {
        return caught as ProviderValidationError;
      }
      return null;
    })();
    expect(error?.field).toBe('customModel');
    expect(() => normalizePresetParams(seedance, { defaultModel: 'doubao-seedance-2-0-fast-260128' })).not.toThrow();
    expect(
      normalizePresetParams(seedance, {
        defaultModel: 'custom',
        customModel: 'ep-20260101-abcde',
        customProfile: 'seedance_2',
      }),
    ).toEqual({ defaultModel: 'custom', customModel: 'ep-20260101-abcde', customProfile: 'seedance_2' });
  });

  it.each([
    ['an_unknown_default_model', seedance, { defaultModel: 'doubao-seedance-9' }, 'defaultModel'],
    ['a_custom_model_with_the_wrong_prefix', seedance, { defaultModel: 'custom', customModel: 'gpt-4' }, 'customModel'],
    ['a_bare_prefix_as_custom_model', seedance, { defaultModel: 'custom', customModel: 'ep-' }, 'customModel'],
    ['an_unknown_custom_profile', seedance, { customProfile: 'turbo' }, 'customProfile'],
    ['an_unknown_resource_id', tts, { resourceId: 'seed-tts-3.0' }, 'resourceId'],
    ['a_voice_with_a_space', tts, { defaultVoice: 'bad voice' }, 'defaultVoice'],
    ['a_voice_starting_with_a_dash', tts, { defaultVoice: '-x' }, 'defaultVoice'],
    ['a_malformed_seedream_model', preset('ark-seedream'), { defaultModel: 'bad model' }, 'defaultModel'],
    ['a_non_string_value', tts, { resourceId: 5 }, 'resourceId'],
  ])('rejects_%s_naming_the_field', (_name, target, raw, field) => {
    const error = (() => {
      try {
        normalizePresetParams(target, raw);
      } catch (caught) {
        return caught as ProviderValidationError;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(ProviderValidationError);
    expect(error?.field).toBe(field);
    expect(error?.code).toBe('invalid_request');
  });

  it.each(['text', ['array'], 7])('rejects_a_non_object_params_value_%j', (raw) => {
    expect(() => normalizePresetParams(tts, raw)).toThrow(ProviderValidationError);
  });

  it('accepts_a_voice_outside_the_catalog_when_it_looks_like_an_id', () => {
    expect(normalizePresetParams(tts, { defaultVoice: 'zh_female_brand_new_voice' }).defaultVoice).toBe(
      'zh_female_brand_new_voice',
    );
  });
});

describe('presets and adapters correspond one to one (AC-2)', () => {
  const accessors: Record<CapabilityId, (presetId: string) => { presetId: string }> = {
    ai_image: getImageAdapter,
    ai_video: getVideoAdapter,
    tts: getSpeechAdapter,
    image_search: getImageSearchAdapter,
    video_search: getVideoSearchAdapter,
    audio_search: getAudioSearchAdapter,
  };

  it('registers_an_adapter_for_every_preset_and_a_preset_for_every_adapter', () => {
    expect([...listAdapterPresetIds()].sort()).toEqual(PROVIDER_PRESETS.map((entry) => entry.id).sort());
  });

  it('answers_every_preset_through_the_accessor_of_its_own_capability', () => {
    for (const entry of PROVIDER_PRESETS) {
      expect(accessors[entry.capabilityId](entry.id).presetId).toBe(entry.id);
    }
  });

  it('refuses_a_preset_id_through_the_accessor_of_another_capability', () => {
    expect(() => getImageAdapter('unsplash')).toThrow(/no image adapter/);
    expect(() => getSpeechAdapter('ark-seedance')).toThrow(/no speech adapter/);
  });

  it.each(Object.entries(accessors))('throws_a_plain_error_for_an_unknown_id_in_%s', (_capability, accessor) => {
    const error = (() => {
      try {
        accessor('no-such-preset');
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ProviderValidationError);
    expect((error as Error).message).toContain('no-such-preset');
  });
});
