import { afterEach, describe, expect, it, vi } from 'vitest';
import { arkImageAdapter } from '@/lib/media/adapters/ark-image';
import { arkVideoAdapter } from '@/lib/media/adapters/ark-video';
import { VIDEO_MODEL_SPECS } from '@/lib/media/adapters/ark-video-specs';
import { freesoundAdapter } from '@/lib/media/adapters/freesound';
import { pexelsAdapter } from '@/lib/media/adapters/pexels';
import { unsplashAdapter } from '@/lib/media/adapters/unsplash';
import { volcanoTtsAdapter } from '@/lib/media/adapters/volcano-tts';
import { limitsFor } from '@/lib/media/limits';
import { CAPABILITY_IDS } from '@/lib/media/types';
import { makeContext } from './adapters/helpers';

afterEach(() => {
  vi.unstubAllEnvs();
});

const seedream = (defaultModel?: string) => ({
  preset: 'ark-seedream',
  params: defaultModel === undefined ? {} : { defaultModel },
});
const tts = (resourceId: string, extra: Record<string, unknown> = {}) => ({
  preset: 'volcano-tts',
  params: { resourceId, ...extra },
});

describe('limitsFor ai_image', () => {
  it('lists_the_six_sizes_and_the_fixed_limits', () => {
    const limits = limitsFor('ai_image', [seedream()]);
    expect(limits).toEqual({
      sizes: ['1024x1024', '2048x2048', '1280x720', '720x1280', '1024x576', '576x1024'],
      defaultSize: '2048x2048',
      maxCount: 4,
      promptMaxChars: 2000,
      maxReferenceImages: 1,
      watermarkDefault: true,
      models: ['doubao-seedream-5-0-260128'],
    });
  });

  it('unions_the_default_models_of_the_ready_instances_without_duplicates', () => {
    const models = limitsFor('ai_image', [seedream(), seedream('doubao-seedream-4-0-250828'), seedream()]).models;
    expect(models).toEqual(['doubao-seedream-5-0-260128', 'doubao-seedream-4-0-250828']);
  });

  it('lists_no_model_when_no_instance_is_ready', () => {
    expect(limitsFor('ai_image', []).models).toEqual([]);
  });
});

describe('limitsFor ai_video', () => {
  it('offers_the_built_in_table_duration_ratios_and_prompt_limit', () => {
    const limits = limitsFor('ai_video', []);
    expect(limits.models).toEqual(VIDEO_MODEL_SPECS);
    expect(limits.duration).toEqual({ min: 4, max: 12, default: 5 });
    expect(limits.aspectRatios).toEqual(['16:9', '9:16', '1:1']);
    expect(limits.promptMaxChars).toBe(2000);
  });

  it('adds_each_custom_model_once_after_the_built_ins', () => {
    const custom = { defaultModel: 'custom', customModel: 'ep-20260101-aaaaa', customProfile: 'seedance_2' };
    const limits = limitsFor('ai_video', [
      { preset: 'ark-seedance', params: custom },
      { preset: 'ark-seedance', params: custom },
      { preset: 'ark-seedance', params: { defaultModel: 'custom', customModel: 'doubao-seedance-x', customProfile: 'text_only' } },
    ]);
    const ids = (limits.models as Array<{ id: string }>).map((model) => model.id);
    expect(ids.slice(0, 3)).toEqual(VIDEO_MODEL_SPECS.map((spec) => spec.id));
    expect(ids.slice(3)).toEqual(['ep-20260101-aaaaa', 'doubao-seedance-x']);
  });

  it('exposes_the_camera_fixed_capability_flag_of_every_model', () => {
    for (const model of limitsFor('ai_video', []).models as Array<{ supportsCameraFixed: boolean }>) {
      expect(model.supportsCameraFixed).toBe(false);
    }
  });

  it('returns_copies_so_a_caller_cannot_alter_the_shared_table', () => {
    const first = limitsFor('ai_video', []);
    (first.models as unknown[]).pop();
    (first.aspectRatios as string[]).length = 0;
    expect(limitsFor('ai_video', []).models).toHaveLength(VIDEO_MODEL_SPECS.length);
    expect(limitsFor('ai_video', []).aspectRatios).toHaveLength(3);
  });
});

describe('limitsFor tts', () => {
  it('reads_the_character_limit_from_the_environment_and_clamps_it', () => {
    expect(limitsFor('tts', [tts('seed-tts-2.0')]).maxChars).toBe(1000);
    vi.stubEnv('MEDIA_TTS_MAX_CHARS', '2500');
    expect(limitsFor('tts', [tts('seed-tts-2.0')]).maxChars).toBe(2500);
    vi.stubEnv('MEDIA_TTS_MAX_CHARS', '999999');
    expect(limitsFor('tts', [tts('seed-tts-2.0')]).maxChars).toBe(10000);
    vi.stubEnv('MEDIA_TTS_MAX_CHARS', 'many');
    expect(limitsFor('tts', [tts('seed-tts-2.0')]).maxChars).toBe(1000);
  });

  it('fixes_the_speed_range_and_the_only_format', () => {
    const limits = limitsFor('tts', [tts('seed-tts-2.0')]);
    expect(limits.speed).toEqual({ min: 0.5, max: 2, default: 1 });
    expect(limits.formats).toEqual(['mp3']);
  });

  it('filters_voices_by_the_generation_of_each_ready_instances_resource', () => {
    const v2 = limitsFor('tts', [tts('seed-tts-2.0')]).voices as Array<{ generation: string }>;
    expect(v2.length).toBeGreaterThan(0);
    expect(new Set(v2.map((voice) => voice.generation))).toEqual(new Set(['2.0']));
    const v1 = limitsFor('tts', [tts('seed-tts-1.0-concurr')]).voices as Array<{ generation: string }>;
    expect(new Set(v1.map((voice) => voice.generation))).toEqual(new Set(['1.0']));
    const both = limitsFor('tts', [tts('seed-tts-2.0'), tts('seed-tts-1.0')]).voices as unknown[];
    expect(both).toHaveLength(v2.length + v1.length);
  });

  it('describes_each_voice_with_the_five_documented_fields', () => {
    const [voice] = limitsFor('tts', [tts('seed-tts-2.0')]).voices as Array<Record<string, unknown>>;
    expect(Object.keys(voice ?? {}).sort()).toEqual(['category', 'generation', 'id', 'label', 'language']);
  });

  it('defaults_the_voice_from_the_first_instance_or_its_generation', () => {
    expect(limitsFor('tts', [tts('seed-tts-2.0')]).defaultVoice).toBe('zh_male_shaonianzixin_uranus_bigtts');
    expect(limitsFor('tts', [tts('seed-tts-1.0')]).defaultVoice).toBe('zh_male_shaonianzixin_moon_bigtts');
    expect(limitsFor('tts', [tts('seed-tts-2.0', { defaultVoice: 'zh_female_vv_uranus_bigtts' })]).defaultVoice).toBe(
      'zh_female_vv_uranus_bigtts',
    );
    expect(limitsFor('tts', []).defaultVoice).toBeNull();
    expect(limitsFor('tts', []).voices).toEqual([]);
  });

  it('treats_an_instance_without_a_resource_id_as_the_default_resource', () => {
    const voices = limitsFor('tts', [{ preset: 'volcano-tts', params: {} }]).voices as unknown[];
    expect(voices).toHaveLength(102);
  });
});

describe('limitsFor search capabilities', () => {
  it('describes_image_search', () => {
    expect(limitsFor('image_search', [])).toEqual({
      perPage: { max: 30, default: 20 },
      orientations: ['landscape', 'portrait', 'squarish'],
      colors: [
        'black_and_white', 'black', 'white', 'yellow', 'orange', 'red',
        'purple', 'magenta', 'green', 'teal', 'blue',
      ],
      orderBy: ['relevant', 'latest'],
    });
  });

  it('describes_video_search', () => {
    expect(limitsFor('video_search', [])).toEqual({
      perPage: { max: 80, default: 20 },
      orientations: ['landscape', 'portrait', 'mixed'],
    });
  });

  it('describes_audio_search', () => {
    expect(limitsFor('audio_search', [])).toEqual({
      perPage: { max: 150, default: 20 },
      audioTypes: ['music', 'sound-effect', 'speech', 'ambient', 'nature'],
      sorts: ['score', 'downloads_desc', 'rating_desc', 'created_desc', 'created_asc', 'duration_asc', 'duration_desc'],
      duration: { minSeconds: 0, maxSeconds: 3600 },
    });
  });

  it('answers_every_capability', () => {
    for (const capabilityId of CAPABILITY_IDS) {
      expect(typeof limitsFor(capabilityId, [])).toBe('object');
    }
  });
});

describe('limits and adapters validate the same values (form and validator cannot drift)', () => {
  const ctx = makeContext({ params: { resourceId: 'seed-tts-2.0' } });

  it('accepts_every_advertised_image_size', () => {
    for (const size of limitsFor('ai_image', []).sizes as string[]) {
      expect(arkImageAdapter.normalize({ prompt: 'x', size }, ctx).size).toBe(size);
    }
  });

  it('accepts_every_advertised_video_ratio_and_every_resolution_of_every_model', () => {
    const limits = limitsFor('ai_video', []);
    for (const aspectRatio of limits.aspectRatios as string[]) {
      expect(arkVideoAdapter.normalize({ prompt: 'x', aspectRatio }, ctx).aspectRatio).toBe(aspectRatio);
    }
    const duration = limits.duration as { min: number; max: number };
    expect(arkVideoAdapter.normalize({ prompt: 'x', duration: duration.min }, ctx).duration).toBe(duration.min);
    expect(arkVideoAdapter.normalize({ prompt: 'x', duration: duration.max }, ctx).duration).toBe(duration.max);
    expect(() => arkVideoAdapter.normalize({ prompt: 'x', duration: duration.max + 1 }, ctx)).toThrow();
    for (const model of limits.models as Array<{ id: string; modes: string[]; resolutions: string[] }>) {
      for (const resolution of model.resolutions) {
        const input = arkVideoAdapter.normalize({ prompt: 'x', model: model.id, resolution }, ctx);
        expect(arkVideoAdapter.supports(input, ctx)).toBe(true);
      }
    }
  });

  it('accepts_every_advertised_search_filter_and_clamps_to_the_advertised_page_size', () => {
    const image = limitsFor('image_search', []) as {
      perPage: { max: number };
      orientations: string[];
      colors: string[];
      orderBy: string[];
    };
    for (const orientation of image.orientations) unsplashAdapter.normalize({ query: 'x', orientation }, ctx);
    for (const color of image.colors) unsplashAdapter.normalize({ query: 'x', color }, ctx);
    for (const orderBy of image.orderBy) unsplashAdapter.normalize({ query: 'x', orderBy }, ctx);
    expect(unsplashAdapter.normalize({ query: 'x', perPage: 9999 }, ctx).perPage).toBe(image.perPage.max);

    const video = limitsFor('video_search', []) as { perPage: { max: number }; orientations: string[] };
    for (const orientation of video.orientations) pexelsAdapter.normalize({ query: 'x', orientation }, ctx);
    expect(pexelsAdapter.normalize({ query: 'x', perPage: 9999 }, ctx).perPage).toBe(video.perPage.max);

    const audio = limitsFor('audio_search', []) as {
      perPage: { max: number };
      audioTypes: string[];
      sorts: string[];
      duration: { minSeconds: number; maxSeconds: number };
    };
    for (const audioType of audio.audioTypes) freesoundAdapter.normalize({ query: 'x', audioType }, ctx);
    for (const sort of audio.sorts) expect(freesoundAdapter.normalize({ query: 'x', sort }, ctx).sort).toBe(sort);
    expect(freesoundAdapter.normalize({ query: 'x', perPage: 9999 }, ctx).perPage).toBe(audio.perPage.max);
    freesoundAdapter.normalize(
      { query: 'x', minDurationSeconds: audio.duration.minSeconds, maxDurationSeconds: audio.duration.maxSeconds },
      ctx,
    );
  });

  it('accepts_every_advertised_voice_for_its_own_resource', () => {
    const limits = limitsFor('tts', [tts('seed-tts-2.0')]);
    for (const voice of (limits.voices as Array<{ id: string }>).slice(0, 25)) {
      const input = volcanoTtsAdapter.normalize({ text: 'x', voice: voice.id }, ctx);
      expect(volcanoTtsAdapter.supports(input, ctx)).toBe(true);
    }
    const speed = limits.speed as { min: number; max: number };
    expect(volcanoTtsAdapter.normalize({ text: 'x', speed: speed.min }, ctx).speed).toBe(speed.min);
    expect(volcanoTtsAdapter.normalize({ text: 'x', speed: speed.max }, ctx).speed).toBe(speed.max);
  });
});
