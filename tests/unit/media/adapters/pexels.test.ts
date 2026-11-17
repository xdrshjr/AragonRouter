import { describe, expect, it } from 'vitest';
import { pexelsAdapter, selectPexelsVideoFile } from '@/lib/media/adapters/pexels';
import { AdapterContractError } from '@/lib/media/errors';
import { catchError, jsonResponse, makeContext, SECRET } from './helpers';

const CONTEXT = makeContext();

const file = (width: number, height: number, extra: Record<string, unknown> = {}) => ({
  id: width * height,
  quality: 'sd',
  file_type: 'video/mp4',
  width,
  height,
  link: `https://videos.pexels.com/video-files/1/${width}x${height}.mp4`,
  ...extra,
});

/** One video as `GET /videos/search` returns it. */
const VIDEO = {
  id: 3571264,
  width: 3840,
  height: 2160,
  url: 'https://www.pexels.com/video/ocean-waves-3571264/',
  image: 'https://images.pexels.com/videos/3571264/pictures/preview-0.jpg',
  duration: 12.5,
  user: { id: 5, name: 'Ruvim Miksanskiy', url: 'https://www.pexels.com/@digitech' },
  video_files: [
    file(3840, 2160, { quality: 'uhd' }),
    file(1280, 720, { quality: 'hd' }),
    file(640, 360),
    { id: 9, quality: 'hls', file_type: 'application/x-mpegURL', width: null, height: null, link: 'https://videos.pexels.com/x.m3u8' },
  ],
  video_pictures: [{ id: 1, nr: 0, picture: 'https://images.pexels.com/videos/3571264/pictures/p0.jpg' }],
};

const PAGE = {
  page: 1,
  per_page: 20,
  total_results: 8123,
  next_page: 'https://api.pexels.com/videos/search/?page=2&per_page=20&query=ocean',
  videos: [VIDEO],
};

function normalize(raw: Record<string, unknown>) {
  return pexelsAdapter.normalize({ query: 'ocean', ...raw }, CONTEXT);
}

describe('selectPexelsVideoFile', () => {
  it('prefers_1280_by_720', () => {
    const files = [file(1920, 1080), file(640, 360), file(1280, 720), file(960, 540)];
    expect(selectPexelsVideoFile(files)).toBe(files[2]);
  });

  it('falls_back_to_640_by_360_when_there_is_no_hd_file', () => {
    const files = [file(1920, 1080), file(640, 360), file(960, 540)];
    expect(selectPexelsVideoFile(files)).toBe(files[1]);
  });

  it('otherwise_takes_the_median_by_area', () => {
    const odd = [file(1920, 1080), file(426, 240), file(960, 540)];
    expect(selectPexelsVideoFile(odd)).toBe(odd[2]);
    const even = [file(1920, 1080), file(426, 240), file(960, 540), file(3840, 2160)];
    // Ascending by area: 426x240, 960x540, 1920x1080, 3840x2160 -> element 2 is 1920x1080.
    expect(selectPexelsVideoFile(even)).toBe(even[0]);
  });

  it('does_not_reorder_the_callers_list_and_handles_empty_and_single_lists', () => {
    const files = [file(1920, 1080), file(426, 240), file(960, 540)];
    const copy = [...files];
    selectPexelsVideoFile(files);
    expect(files).toEqual(copy);
    expect(selectPexelsVideoFile([])).toBeUndefined();
    const single = [file(1, 1)];
    expect(selectPexelsVideoFile(single)).toBe(single[0]);
  });

  it('treats_a_file_without_dimensions_as_the_smallest', () => {
    const files = [{ link: 'a' }, file(960, 540), file(1920, 1080)];
    expect(selectPexelsVideoFile(files)).toBe(files[1]);
  });
});

describe('pexels request', () => {
  it('sends_the_bare_key_with_no_scheme_prefix', () => {
    const request = pexelsAdapter.buildRequest(normalize({}), CONTEXT);
    expect(request.method).toBe('GET');
    expect(request.path).toBe('/videos/search');
    expect(request.headers).toEqual({ Authorization: SECRET });
    expect(request.headers.Authorization).not.toMatch(/^(Bearer|Token|Client-ID)/);
  });

  it('defaults_to_the_first_page_of_twenty', () => {
    expect(pexelsAdapter.buildRequest(normalize({}), CONTEXT).query).toEqual({
      query: 'ocean',
      page: 1,
      per_page: 20,
    });
  });

  it('clamps_per_page_to_80_and_sends_the_requested_page', () => {
    const input = normalize({ perPage: 200, page: 4 });
    expect(input.perPage).toBe(80);
    expect(pexelsAdapter.buildRequest(input, CONTEXT).query).toMatchObject({ per_page: 80, page: 4 });
  });

  it('forwards_landscape_and_portrait_but_not_mixed', () => {
    expect(pexelsAdapter.buildRequest(normalize({ orientation: 'portrait' }), CONTEXT).query).toHaveProperty(
      'orientation',
      'portrait',
    );
    expect(pexelsAdapter.buildRequest(normalize({ orientation: 'landscape' }), CONTEXT).query).toHaveProperty(
      'orientation',
      'landscape',
    );
    expect(pexelsAdapter.buildRequest(normalize({ orientation: 'mixed' }), CONTEXT).query).not.toHaveProperty(
      'orientation',
    );
  });

  it('rejects_an_unknown_orientation_and_a_missing_query', () => {
    expect((catchError(() => normalize({ orientation: 'square' })) as AdapterContractError).field).toBe('orientation');
    expect((catchError(() => normalize({ query: '' })) as AdapterContractError).field).toBe('query');
  });
});

describe('pexels response', () => {
  it('normalises_a_realistic_page_choosing_the_hd_file', () => {
    const page = pexelsAdapter.interpretResponse(jsonResponse(PAGE), normalize({}), CONTEXT);
    const hd = 'https://videos.pexels.com/video-files/1/1280x720.mp4';
    expect(page).toEqual({
      items: [
        {
          id: '3571264',
          width: 1280,
          height: 720,
          durationMs: 12500,
          thumbUrl: VIDEO.image,
          previewUrl: hd,
          downloadUrl: hd,
          author: { name: 'Ruvim Miksanskiy', url: 'https://www.pexels.com/@digitech' },
          pageUrl: 'https://www.pexels.com/video/ocean-waves-3571264/',
        },
      ],
      total: 8123,
      hasMore: true,
      nextPage: 2,
      attribution: { source: 'Pexels', text: 'Videos provided by Pexels', url: 'https://www.pexels.com' },
    });
  });

  it('ends_the_paging_when_pexels_names_no_next_page', () => {
    const { next_page: _dropped, ...last } = PAGE;
    const page = pexelsAdapter.interpretResponse(jsonResponse(last), normalize({ page: 407 }), CONTEXT);
    expect(page.hasMore).toBe(false);
    expect(page.nextPage).toBeNull();
  });

  it('never_selects_a_streaming_playlist', () => {
    const onlyHls = { ...VIDEO, video_files: [VIDEO.video_files[3]] };
    expect(() =>
      pexelsAdapter.interpretResponse(jsonResponse({ ...PAGE, videos: [onlyHls] }), normalize({}), CONTEXT),
    ).toThrow(AdapterContractError);
  });

  it('uses_the_first_video_picture_when_the_cover_is_missing', () => {
    const { image: _cover, ...noCover } = VIDEO;
    const page = pexelsAdapter.interpretResponse(jsonResponse({ ...PAGE, videos: [noCover] }), normalize({}), CONTEXT);
    expect(page.items[0]?.thumbUrl).toBe('https://images.pexels.com/videos/3571264/pictures/p0.jpg');
  });

  it('answers_an_empty_result_set_and_rejects_a_missing_list', () => {
    const empty = pexelsAdapter.interpretResponse(
      jsonResponse({ page: 1, per_page: 20, total_results: 0, videos: [] }),
      normalize({}),
      CONTEXT,
    );
    expect(empty).toMatchObject({ items: [], total: 0, hasMore: false });
    expect(() => pexelsAdapter.interpretResponse(jsonResponse({ page: 1 }), normalize({}), CONTEXT)).toThrow(
      AdapterContractError,
    );
  });
});
