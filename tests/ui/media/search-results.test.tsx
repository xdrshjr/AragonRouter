/**
 * AC-28 (Studio part): search results always end with the catalogue's credit line, its link is
 * rendered only for http(s), and nothing from a payload can put a `javascript:` or `data:` link
 * into the page. Also the three result layouts, "preview quality", "load more" and "save".
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SearchItemDto } from '@/components/console/api';
import type { Attribution } from '@/components/console/capability-types';
import { SearchFilterBar } from '@/components/console/media/SearchFilters';
import {
  AttributionFooter,
  SaveButton,
  SearchResultGrid,
  type SaveState,
} from '@/components/console/media/SearchResultGrid';
import { saveKeyOf } from '@/components/console/media/save-states';
import { SearchTab } from '@/components/console/media/SearchTab';
import { readSearchLimits } from '@/components/console/media/studio-limits';
import { en, renderZh } from '../support/i18n';
import { attrOf, openTags, textOf } from './support/html';
import { allCapabilities, capabilityFixture } from './support/fixtures';

function item(overrides: Partial<SearchItemDto> = {}): SearchItemDto {
  return {
    id: 'r1',
    title: null,
    description: 'A mountain lake',
    width: 800,
    height: 600,
    durationMs: null,
    color: null,
    thumbUrl: 'https://cdn.example/r1-thumb.jpg',
    previewUrl: null,
    downloadUrl: 'https://cdn.example/r1.jpg',
    authorName: 'Ada',
    authorUrl: null,
    pageUrl: 'https://example.com/photos/r1',
    downloadLocation: null,
    tags: [],
    license: null,
    waveformUrl: null,
    ...overrides,
  };
}

const CREDIT: Attribution = {
  source: 'catalogue',
  text: 'Photos provided by the catalogue',
  url: 'https://example.com/credit',
};

function grid(
  kind: 'images' | 'videos' | 'sounds',
  items: SearchItemDto[],
  options: {
    attribution?: Attribution | null;
    saveStates?: Record<string, SaveState>;
    hasMore?: boolean;
  } = {},
): string {
  return renderToStaticMarkup(
    <SearchResultGrid
      kind={kind}
      items={items}
      attribution={options.attribution === undefined ? CREDIT : options.attribution}
      saveStates={options.saveStates ?? {}}
      onSave={() => undefined}
      hasMore={options.hasMore ?? false}
      isLoadingMore={false}
      onLoadMore={() => undefined}
    />,
  );
}

describe('the attribution footer', () => {
  it('always renders, for every kind and even with no results or no credit payload', () => {
    for (const kind of ['images', 'videos', 'sounds'] as const) {
      const html = grid(kind, [item()]);
      expect(html, kind).toContain('<footer');
      expect(textOf(html), kind).toContain(CREDIT.text);
    }
    const empty = grid('images', [], { attribution: null });
    expect(empty).toContain('<footer');
    expect(textOf(empty)).toContain(en('media.search.attributionFallback'));
  });

  it('links an http(s) credit URL, safely', () => {
    const html = renderToStaticMarkup(<AttributionFooter attribution={CREDIT} />);
    const link = openTags(html, 'a')[0] ?? '';
    expect(attrOf(link, 'href')).toBe('https://example.com/credit');
    expect(attrOf(link, 'rel')).toContain('noopener');
    expect(attrOf(link, 'rel')).toContain('noreferrer');
    expect(attrOf(link, 'target')).toBe('_blank');
  });

  it('never renders a javascript:, data:, relative or empty credit URL as a link', () => {
    for (const url of [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'vbscript:msgbox(1)',
      '//evil.example/x',
      '/api/admin/keys',
      '',
    ]) {
      const html = renderToStaticMarkup(<AttributionFooter attribution={{ ...CREDIT, url }} />);
      expect(openTags(html, 'a'), url).toEqual([]);
      expect(html, url).not.toMatch(/href="(javascript|data|vbscript):/i);
      expect(textOf(html), url).toContain(CREDIT.text);
    }
  });

  it('shows the credit sentence and the link, never the bookkeeping source tag', () => {
    const html = renderToStaticMarkup(
      <AttributionFooter attribution={{ source: 'internal-source-tag', text: 'Credit line', url: '' }} />,
    );
    expect(html).not.toContain('internal-source-tag');
    expect(textOf(html)).toContain('Credit line');
  });

  it('is labelled and translated', () => {
    const html = renderZh(<AttributionFooter attribution={null} />);
    expect(textOf(html)).toContain('署名');
    expect(textOf(html)).toContain('第三方素材库');
  });
});

describe('photos, clips and sounds', () => {
  it('lays photos out as a masonry of columns with their author and a save button each', () => {
    const html = grid('images', [item(), item({ id: 'r2', authorName: 'Bo' })]);
    expect(html).toContain('columns-2');
    expect(openTags(html, 'img')).toHaveLength(2);
    expect(html).toMatch(/referrer[Pp]olicy="no-referrer"/);
    expect(textOf(html)).toContain('by Ada');
    expect(textOf(html).match(/Save to my assets/g)).toHaveLength(2);
  });

  it('renders no src for a thumbnail that is not http(s)', () => {
    const html = grid('images', [item({ thumbUrl: 'javascript:alert(1)', previewUrl: 'data:image/png;base64,AAAA' })]);
    expect(html).not.toMatch(/src="(javascript|data):/i);
    expect(openTags(html, 'img')).toHaveLength(0);
    expect(textOf(html)).toContain(en('media.search.noPreview'));
  });

  it('never links an entry page that is not http(s)', () => {
    const html = grid('images', [item({ pageUrl: 'javascript:alert(1)' })]);
    expect(html).not.toMatch(/href="javascript:/i);
    expect(textOf(html)).toContain('by Ada');
  });

  it('shows a clip as a card with a play button for the hover preview', () => {
    const html = grid('videos', [
      item({
        id: 'v1',
        durationMs: 8000,
        previewUrl: 'https://cdn.example/v1.mp4',
        thumbUrl: 'https://cdn.example/v1.jpg',
      }),
    ]);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain(`aria-label="${en('media.search.playPreview')}"`);
    expect(textOf(html)).toContain('0:08');
    // The preview video is not in the markup until someone asks for it.
    expect(html).not.toContain('<video');
  });

  it('shows a sound as a row with an inline player, its waveform and the preview-quality note', () => {
    const html = grid('sounds', [
      item({
        id: 's1',
        title: 'Rain on a roof',
        durationMs: 4500,
        previewUrl: 'https://cdn.example/s1.mp3',
        waveformUrl: 'https://cdn.example/s1.png',
        license: 'CC BY 4.0',
        tags: ['rain', 'roof'],
      }),
    ]);
    expect(html).toContain('<audio');
    expect(attrOf(openTags(html, 'audio')[0] ?? '', 'src')).toBe('https://cdn.example/s1.mp3');
    expect(textOf(html)).toContain('Rain on a roof');
    expect(textOf(html)).toContain(en('media.search.previewQuality'));
    expect(textOf(html)).toContain('Licence: CC BY 4.0');
    expect(openTags(html, 'img')).toHaveLength(1);
  });

  it('plays no audio from an address that is not http(s)', () => {
    const html = grid('sounds', [item({ id: 's2', previewUrl: 'javascript:alert(1)', waveformUrl: 'data:image/png;base64,AA' })]);
    expect(html).not.toContain('<audio');
    expect(html).not.toMatch(/src="(javascript|data):/i);
  });
});

describe('saving and loading more', () => {
  it('shows saving, saved and retry states on the save button', () => {
    expect(textOf(renderToStaticMarkup(<SaveButton state={undefined} onSave={() => undefined} />))).toContain(
      en('media.search.save'),
    );
    const saving = renderToStaticMarkup(<SaveButton state="saving" onSave={() => undefined} />);
    expect(saving).toContain('aria-busy="true"');
    expect(textOf(renderToStaticMarkup(<SaveButton state="saved" onSave={() => undefined} />))).toContain(
      en('media.search.saved'),
    );
    expect(textOf(renderToStaticMarkup(<SaveButton state="failed" onSave={() => undefined} />))).toContain(
      en('media.search.save'),
    );
  });

  it('draws a saved result as saved and the others as savable', () => {
    const html = grid('images', [item(), item({ id: 'r2' })], {
      saveStates: { [saveKeyOf('image_search', 'r1')]: 'saved' },
    });
    expect(textOf(html).match(/Saved/g)).toHaveLength(1);
    expect(textOf(html).match(/Save to my assets/g)).toHaveLength(1);
  });

  it('does not draw a clip as saved because a photo with the same id was', () => {
    const saveStates = { [saveKeyOf('image_search', 'r1')]: 'saved' } as const;

    const html = grid('videos', [item()], { saveStates });

    expect(textOf(html)).not.toMatch(/Saved/);
    expect(textOf(html)).toContain(en('media.search.save'));
  });

  it('offers "load more" only while there is a next page', () => {
    expect(textOf(grid('images', [item()], { hasMore: true }))).toContain(en('media.search.loadMore'));
    expect(textOf(grid('images', [item()], { hasMore: false }))).not.toContain(en('media.search.loadMore'));
  });
});

describe('the filter chips follow the limits', () => {
  const imageLimits = readSearchLimits(capabilityFixture('image_search').limits);
  const audioLimits = readSearchLimits(capabilityFixture('audio_search').limits);
  const noop = () => undefined;

  it('shows orientation, colour and order for photos, with "Any" pressed by default', () => {
    const html = renderToStaticMarkup(
      <SearchFilterBar kind="images" limits={imageLimits} filters={{}} onChange={noop} />,
    );
    for (const group of ['Orientation', 'Colour', 'Order']) expect(textOf(html)).toContain(group);
    expect(textOf(html)).toContain('Teal');
    expect(textOf(html)).toContain('Landscape');
    expect(html).toContain('aria-pressed="true"');
  });

  it('marks the chosen chip as pressed and the others not', () => {
    const html = renderToStaticMarkup(
      <SearchFilterBar kind="images" limits={imageLimits} filters={{ color: 'teal' }} onChange={noop} />,
    );
    const pressed = openTags(html, 'button').filter((tag) => attrOf(tag, 'aria-pressed') === 'true');
    // One pressed chip per group: orientation "Any", colour "Teal", order "Any".
    expect(pressed).toHaveLength(3);
  });

  it('shows type, sort and length for sounds, and nothing for a kind without filters', () => {
    const html = renderToStaticMarkup(
      <SearchFilterBar kind="sounds" limits={audioLimits} filters={{}} onChange={noop} />,
    );
    expect(textOf(html)).toContain('Sound effects');
    expect(textOf(html)).toContain('Most downloaded');
    expect(textOf(html)).toContain('Under 10 s');
    const none = renderToStaticMarkup(
      <SearchFilterBar kind="videos" limits={readSearchLimits({})} filters={{}} onChange={noop} />,
    );
    expect(none).toBe('');
  });

  it('shows an unknown value from the limits under its raw name', () => {
    const limits = readSearchLimits({ orientations: ['landscape', 'panorama'] });
    const html = renderToStaticMarkup(
      <SearchFilterBar kind="videos" limits={limits} filters={{}} onChange={noop} />,
    );
    expect(textOf(html)).toContain('panorama');
  });

  it('translates the chips', () => {
    const html = renderZh(
      <SearchFilterBar kind="images" limits={imageLimits} filters={{}} onChange={noop} />,
    );
    expect(textOf(html)).toContain('横向');
    expect(textOf(html)).toContain('青色');
  });
});

describe('the search tab', () => {
  it('opens on the empty state with a segmented control for the three kinds', () => {
    const html = renderToStaticMarkup(
      <SearchTab capabilities={allCapabilities()} onSpent={() => undefined} onSaved={() => undefined} />,
    );
    expect(textOf(html)).toContain(en('media.search.emptyTitle'));
    expect(html).toContain('role="tablist"');
    for (const label of ['Images', 'Videos', 'Sounds']) expect(textOf(html)).toContain(label);
    expect(textOf(html)).toMatch(/Quota resets at \d{2}:\d{2}/);
  });
});
