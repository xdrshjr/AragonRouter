import { describe, expect, it } from 'vitest';
import { AUDIO_TYPE_FILTERS, buildFreesoundFilter } from '@/lib/media/adapters/freesound-filters';
import { FREESOUND_FIELDS, freesoundAdapter } from '@/lib/media/adapters/freesound';
import { AdapterContractError } from '@/lib/media/errors';
import { limitsFor } from '@/lib/media/limits';
import { catchError, jsonResponse, makeContext, SECRET } from './helpers';

const CONTEXT = makeContext();

/** One sound as `GET /search/text/` returns it when `fields` is given. */
const SOUND = {
  id: 361471,
  name: 'rain on a tin roof.wav',
  description: 'Steady rain recorded from inside a shed.',
  username: 'Jorgen',
  duration: 63.25,
  previews: {
    'preview-hq-mp3': 'https://cdn.freesound.org/previews/361/361471_1-hq.mp3',
    'preview-lq-mp3': 'https://cdn.freesound.org/previews/361/361471_1-lq.mp3',
  },
  images: {
    waveform_m: 'https://cdn.freesound.org/displays/361/361471_1_wave_M.png',
    waveform_l: 'https://cdn.freesound.org/displays/361/361471_1_wave_L.png',
  },
  license: 'http://creativecommons.org/licenses/by/4.0/',
  tags: ['rain', 'roof', 'ambient'],
  filesize: 5_600_000,
  type: 'wav',
  channels: 2,
  bitrate: 1411,
  samplerate: 44100,
  num_downloads: 9120,
};

const PAGE = { count: 4321, next: 'https://freesound.org/apiv2/search/text/?page=2', previous: null, results: [SOUND] };

function normalize(raw: Record<string, unknown>) {
  return freesoundAdapter.normalize({ query: 'rain', ...raw }, CONTEXT);
}

describe('freesound request', () => {
  it('sends_a_token_key_and_an_explicit_fields_projection', () => {
    const request = freesoundAdapter.buildRequest(normalize({}), CONTEXT);
    expect(request.method).toBe('GET');
    expect(request.path).toBe('/search/text/');
    expect(request.headers).toEqual({ Authorization: `Token ${SECRET}` });
    expect(request.query).toEqual({
      query: 'rain',
      page: 1,
      page_size: 20,
      fields: 'id,name,description,username,duration,previews,images,license,tags,filesize,type,channels,bitrate,samplerate,num_downloads',
      sort: 'score',
    });
    expect(FREESOUND_FIELDS.split(',')).toHaveLength(15);
  });

  it('maps_the_bare_sort_aliases_to_the_official_values', () => {
    expect(normalize({ sort: 'downloads' }).sort).toBe('downloads_desc');
    expect(normalize({ sort: 'rating' }).sort).toBe('rating_desc');
    expect(freesoundAdapter.buildRequest(normalize({ sort: 'downloads' }), CONTEXT).query).toHaveProperty(
      'sort',
      'downloads_desc',
    );
  });

  it.each(['score', 'downloads_desc', 'rating_desc', 'created_desc', 'created_asc', 'duration_asc', 'duration_desc'])(
    'accepts_the_official_sort_%s_unchanged',
    (sort) => {
      expect(normalize({ sort }).sort).toBe(sort);
    },
  );

  it.each(['popular', 'constructor', '__proto__', 'downloads_asc', 5])('rejects_the_sort_%s', (sort) => {
    expect((catchError(() => normalize({ sort })) as AdapterContractError).field).toBe('sort');
  });

  it('clamps_page_size_to_150', () => {
    expect(normalize({ perPage: 1000 }).perPage).toBe(150);
    expect(freesoundAdapter.buildRequest(normalize({ perPage: 1000 }), CONTEXT).query).toHaveProperty('page_size', 150);
  });

  it('builds_the_duration_and_type_filter_joined_with_and', () => {
    const request = freesoundAdapter.buildRequest(
      normalize({ audioType: 'nature', minDurationSeconds: 5, maxDurationSeconds: 30 }),
      CONTEXT,
    );
    expect(request.query?.filter).toBe(
      'duration:[5 TO 30] AND (tag:nature OR tag:natural OR tag:outdoor OR tag:environment)',
    );
  });

  it('omits_the_filter_when_nothing_narrows_the_search_and_treats_all_as_no_type', () => {
    expect(freesoundAdapter.buildRequest(normalize({ audioType: 'all' }), CONTEXT).query).not.toHaveProperty('filter');
    expect(freesoundAdapter.buildRequest(normalize({}), CONTEXT).query).not.toHaveProperty('filter');
  });

  it('supports_open_ended_duration_ranges', () => {
    expect(buildFreesoundFilter({ minDurationSeconds: 2.5 })).toBe('duration:[2.5 TO *]');
    expect(buildFreesoundFilter({ maxDurationSeconds: 10 })).toBe('duration:[* TO 10]');
    expect(buildFreesoundFilter({ audioType: 'music' })).toBe(
      '(tag:music OR tag:musical OR tag:song OR tag:melody)',
    );
    expect(buildFreesoundFilter({ audioType: 'toString' })).toBeUndefined();
  });

  it('copies_the_five_type_filters_verbatim', () => {
    expect(AUDIO_TYPE_FILTERS).toEqual({
      music: 'tag:music OR tag:musical OR tag:song OR tag:melody',
      'sound-effect': 'tag:sound-effect OR tag:fx OR tag:effect OR tag:sfx',
      speech: 'tag:speech OR tag:voice OR tag:vocal OR tag:talk',
      ambient: 'tag:ambient OR tag:atmosphere OR tag:drone OR tag:pad',
      nature: 'tag:nature OR tag:natural OR tag:outdoor OR tag:environment',
    });
    expect((limitsFor('audio_search', []).audioTypes as string[]).sort()).toEqual(
      Object.keys(AUDIO_TYPE_FILTERS).sort(),
    );
  });

  const rejected: Array<[string, Record<string, unknown>, string]> = [
    ['an_unknown_audio_type', { audioType: 'podcast' }, 'audioType'],
    ['a_negative_duration', { minDurationSeconds: -1 }, 'minDurationSeconds'],
    ['an_over_long_duration', { maxDurationSeconds: 99999 }, 'maxDurationSeconds'],
    ['a_string_duration', { minDurationSeconds: '5' }, 'minDurationSeconds'],
    ['an_inverted_duration_range', { minDurationSeconds: 30, maxDurationSeconds: 5 }, 'minDurationSeconds'],
    ['a_blank_query', { query: ' ' }, 'query'],
  ];

  it.each(rejected)('rejects_%s', (_name, raw, field) => {
    expect((catchError(() => normalize(raw)) as AdapterContractError).field).toBe(field);
  });
});

describe('freesound response', () => {
  it('normalises_a_realistic_page_using_the_high_quality_preview', () => {
    const page = freesoundAdapter.interpretResponse(jsonResponse(PAGE), normalize({}), CONTEXT);
    expect(page).toEqual({
      items: [
        {
          id: '361471',
          name: 'rain on a tin roof.wav',
          description: 'Steady rain recorded from inside a shed.',
          durationMs: 63250,
          tags: ['rain', 'roof', 'ambient'],
          license: 'http://creativecommons.org/licenses/by/4.0/',
          author: { name: 'Jorgen', url: 'https://freesound.org/people/Jorgen/' },
          previewUrl: SOUND.previews['preview-hq-mp3'],
          downloadUrl: SOUND.previews['preview-hq-mp3'],
          waveformUrl: SOUND.images.waveform_m,
          pageUrl: 'https://freesound.org/people/Jorgen/sounds/361471/',
          sizeBytes: 5_600_000,
          channels: 2,
          sampleRate: 44100,
        },
      ],
      total: 4321,
      hasMore: true,
      nextPage: 2,
      attribution: {
        source: 'Freesound',
        text: 'Sound previews provided by Freesound; each sound keeps its own license',
        url: 'https://freesound.org',
      },
    });
  });

  it('falls_back_to_the_low_quality_preview_and_skips_a_sound_with_none', () => {
    const lowOnly = { ...SOUND, previews: { 'preview-lq-mp3': SOUND.previews['preview-lq-mp3'] } };
    const noPreview = { ...SOUND, id: 2, previews: {} };
    const page = freesoundAdapter.interpretResponse(
      jsonResponse({ ...PAGE, results: [noPreview, lowOnly] }),
      normalize({}),
      CONTEXT,
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.downloadUrl).toBe(SOUND.previews['preview-lq-mp3']);
    expect(page.items[0]?.previewUrl).toBe(SOUND.previews['preview-lq-mp3']);
    expect(() =>
      freesoundAdapter.interpretResponse(jsonResponse({ ...PAGE, results: [noPreview] }), normalize({}), CONTEXT),
    ).toThrow(AdapterContractError);
  });

  it('ends_the_paging_when_next_is_null_and_accepts_tags_as_one_string', () => {
    const csv = { ...SOUND, tags: 'rain, roof ,' };
    const page = freesoundAdapter.interpretResponse(
      jsonResponse({ count: 1, next: null, previous: null, results: [csv] }),
      normalize({ page: 9 }),
      CONTEXT,
    );
    expect(page.hasMore).toBe(false);
    expect(page.nextPage).toBeNull();
    expect(page.items[0]?.tags).toEqual(['rain', 'roof']);
  });

  it('degrades_gracefully_for_a_sparse_sound', () => {
    const sparse = { id: 7, previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/p/7.mp3' } };
    const page = freesoundAdapter.interpretResponse(
      jsonResponse({ count: 1, next: null, results: [sparse] }),
      normalize({}),
      CONTEXT,
    );
    expect(page.items[0]).toEqual({
      id: '7',
      name: 'Unknown',
      description: null,
      durationMs: null,
      tags: [],
      license: null,
      author: { name: 'Unknown', url: null },
      previewUrl: 'https://cdn.freesound.org/p/7.mp3',
      downloadUrl: 'https://cdn.freesound.org/p/7.mp3',
      pageUrl: 'https://freesound.org/s/7/',
    });
  });

  it('answers_an_empty_result_set_and_rejects_a_missing_list', () => {
    const empty = freesoundAdapter.interpretResponse(
      jsonResponse({ count: 0, next: null, previous: null, results: [] }),
      normalize({}),
      CONTEXT,
    );
    expect(empty).toMatchObject({ items: [], total: 0, hasMore: false, nextPage: null });
    expect(() => freesoundAdapter.interpretResponse(jsonResponse({ count: 0 }), normalize({}), CONTEXT)).toThrow(
      AdapterContractError,
    );
  });
});
