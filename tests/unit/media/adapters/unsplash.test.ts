import { describe, expect, it } from 'vitest';
import { unsplashAdapter } from '@/lib/media/adapters/unsplash';
import { AdapterContractError } from '@/lib/media/errors';
import { authHeadersFor, requirePreset } from '@/lib/media/presets';
import { catchError, jsonResponse, makeContext, SECRET } from './helpers';

const CONTEXT = makeContext();

/** One photo as `GET /search/photos` returns it (trimmed to what the API documents). */
const PHOTO = {
  id: 'Dwu85P9SOIk',
  created_at: '2016-05-03T11:00:28-04:00',
  width: 2448,
  height: 3264,
  color: '#6E633A',
  blur_hash: 'LFC$yHwc8^$yIAS$%M%00KxukYIp',
  description: 'A man drinking a coffee.',
  alt_description: 'man drinking coffee',
  urls: {
    raw: 'https://images.unsplash.com/photo-1?ixid=raw',
    full: 'https://images.unsplash.com/photo-1?ixid=full&q=85',
    regular: 'https://images.unsplash.com/photo-1?ixid=regular&w=1080',
    small: 'https://images.unsplash.com/photo-1?ixid=small&w=400',
    thumb: 'https://images.unsplash.com/photo-1?ixid=thumb&w=200',
  },
  links: {
    self: 'https://api.unsplash.com/photos/Dwu85P9SOIk',
    html: 'https://unsplash.com/photos/Dwu85P9SOIk',
    download: 'https://unsplash.com/photos/Dwu85P9SOIk/download',
    download_location: 'https://api.unsplash.com/photos/Dwu85P9SOIk/download',
  },
  user: { id: 'u1', username: 'ugmonk', name: 'Jeff Sheldon' },
};

const PAGE = { total: 133, total_pages: 7, results: [PHOTO] };

function normalize(raw: Record<string, unknown>) {
  return unsplashAdapter.normalize({ query: 'office', ...raw }, CONTEXT);
}

describe('unsplash request', () => {
  it('sends_a_client_id_key_and_the_api_version_to_the_search_endpoint', () => {
    const request = unsplashAdapter.buildRequest(normalize({}), CONTEXT);
    expect(request.method).toBe('GET');
    expect(request.path).toBe('/search/photos');
    expect(request.headers).toEqual({
      Authorization: `Client-ID ${SECRET}`,
      'Accept-Version': 'v1',
    });
    expect(request.headers).toEqual(authHeadersFor(requirePreset('unsplash'), SECRET));
    expect(request.body).toBeUndefined();
  });

  it('defaults_the_query_to_the_first_page_of_twenty_ordered_by_relevance', () => {
    expect(unsplashAdapter.buildRequest(normalize({}), CONTEXT).query).toEqual({
      query: 'office',
      page: 1,
      per_page: 20,
      order_by: 'relevant',
    });
  });

  it('passes_the_page_and_filters_through_and_treats_all_as_no_filter', () => {
    const request = unsplashAdapter.buildRequest(
      normalize({ page: 3, perPage: 10, orientation: 'portrait', color: 'teal', orderBy: 'latest' }),
      CONTEXT,
    );
    expect(request.query).toEqual({
      query: 'office',
      page: 3,
      per_page: 10,
      order_by: 'latest',
      orientation: 'portrait',
      color: 'teal',
    });
    const unfiltered = unsplashAdapter.buildRequest(normalize({ orientation: 'all', color: 'all' }), CONTEXT);
    expect(unfiltered.query).not.toHaveProperty('orientation');
    expect(unfiltered.query).not.toHaveProperty('color');
  });

  it('clamps_per_page_to_the_unsplash_maximum_of_30', () => {
    expect(normalize({ perPage: 500 }).perPage).toBe(30);
    expect(normalize({ perPage: 30 }).perPage).toBe(30);
  });

  const rejected: Array<[string, Record<string, unknown>, string]> = [
    ['a_missing_query', { query: undefined }, 'query'],
    ['a_blank_query', { query: '  ' }, 'query'],
    ['page_zero', { page: 0 }, 'page'],
    ['a_fractional_page', { page: 1.5 }, 'page'],
    ['a_zero_per_page', { perPage: 0 }, 'perPage'],
    ['an_unknown_orientation', { orientation: 'diagonal' }, 'orientation'],
    ['an_unknown_color', { color: 'ultraviolet' }, 'color'],
    ['popular_ordering_which_search_photos_rejects', { orderBy: 'popular' }, 'orderBy'],
  ];

  it.each(rejected)('rejects_%s', (_name, raw, field) => {
    const error = catchError(() => normalize(raw));
    expect(error).toBeInstanceOf(AdapterContractError);
    expect((error as AdapterContractError).field).toBe(field);
  });
});

describe('unsplash response', () => {
  it('normalises_a_realistic_page_with_attribution_and_the_next_page', () => {
    const input = normalize({ page: 2 });
    const page = unsplashAdapter.interpretResponse(jsonResponse(PAGE), input, CONTEXT);
    expect(page).toEqual({
      items: [
        {
          id: 'Dwu85P9SOIk',
          description: 'A man drinking a coffee.',
          width: 2448,
          height: 3264,
          color: '#6E633A',
          thumbUrl: PHOTO.urls.small,
          previewUrl: PHOTO.urls.regular,
          downloadUrl: PHOTO.urls.full,
          author: { name: 'Jeff Sheldon', url: 'https://unsplash.com/@ugmonk' },
          pageUrl: 'https://unsplash.com/photos/Dwu85P9SOIk',
          downloadLocation: 'https://api.unsplash.com/photos/Dwu85P9SOIk/download',
        },
      ],
      total: 133,
      hasMore: true,
      nextPage: 3,
      attribution: { source: 'Unsplash', text: 'Photos provided by Unsplash', url: 'https://unsplash.com' },
    });
  });

  it('ends_the_paging_on_the_last_page', () => {
    const input = normalize({ page: 7 });
    const page = unsplashAdapter.interpretResponse(jsonResponse(PAGE), input, CONTEXT);
    expect(page.hasMore).toBe(false);
    expect(page.nextPage).toBeNull();
  });

  it('falls_back_to_the_total_when_total_pages_is_absent', () => {
    const input = normalize({ page: 1, perPage: 20 });
    const open = unsplashAdapter.interpretResponse(jsonResponse({ total: 21, results: [PHOTO] }), input, CONTEXT);
    expect(open.hasMore).toBe(true);
    const done = unsplashAdapter.interpretResponse(jsonResponse({ total: 20, results: [PHOTO] }), input, CONTEXT);
    expect(done.nextPage).toBeNull();
  });

  it('falls_back_to_the_alt_description_and_omits_a_missing_download_location', () => {
    const bare = { ...PHOTO, description: null, links: { html: PHOTO.links.html } };
    const page = unsplashAdapter.interpretResponse(jsonResponse({ total: 1, total_pages: 1, results: [bare] }), normalize({}), CONTEXT);
    expect(page.items[0]?.description).toBe('man drinking coffee');
    expect(page.items[0]).not.toHaveProperty('downloadLocation');
  });

  it('answers_an_empty_result_set_without_error', () => {
    const page = unsplashAdapter.interpretResponse(jsonResponse({ total: 0, total_pages: 0, results: [] }), normalize({}), CONTEXT);
    expect(page).toMatchObject({ items: [], total: 0, hasMore: false, nextPage: null });
    expect(page.attribution.source).toBe('Unsplash');
  });

  it('skips_an_entry_it_cannot_show_but_fails_when_none_is_usable', () => {
    const broken = { id: 'x', urls: {} };
    const mixed = unsplashAdapter.interpretResponse(jsonResponse({ total: 2, total_pages: 1, results: [broken, PHOTO] }), normalize({}), CONTEXT);
    expect(mixed.items.map((item) => item.id)).toEqual(['Dwu85P9SOIk']);
    const error = catchError(() =>
      unsplashAdapter.interpretResponse(jsonResponse({ total: 1, results: [broken] }), normalize({}), CONTEXT),
    );
    expect((error as AdapterContractError).code).toBe('invalid_provider_response');
  });

  it('rejects_an_answer_without_a_results_list', () => {
    expect(() => unsplashAdapter.interpretResponse(jsonResponse({ total: 1 }), normalize({}), CONTEXT)).toThrow(
      AdapterContractError,
    );
    expect(() =>
      unsplashAdapter.interpretResponse({ status: 200, headers: {}, body: 'oops' }, normalize({}), CONTEXT),
    ).toThrow(AdapterContractError);
  });

  it('url_encodes_the_username_in_the_profile_link', () => {
    const odd = { ...PHOTO, user: { username: 'a b/c', name: 'Odd' } };
    const page = unsplashAdapter.interpretResponse(jsonResponse({ total: 1, total_pages: 1, results: [odd] }), normalize({}), CONTEXT);
    expect(page.items[0]?.author.url).toBe('https://unsplash.com/@a%20b%2Fc');
  });
});
