/**
 * AC-42 (console half) and AC-47 (banner part): the overview banner lists LLM pools and media
 * pools together, names the capability of a media pool, links each kind to its own page and
 * is fully translated. The LLM wording is pinned byte for byte by `credential-pool-alert`;
 * this file adds what that one cannot see: the media entries and the Chinese frame.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PoolAlertBanner } from '@/components/console/providers/PoolAlertBanner';
import type { PoolAlert } from '@/components/console/types';
import { en, renderZh, zh } from './support/i18n';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const read = (relative: string): string => readFileSync(join(SRC, relative), 'utf8');

const LLM_ALERT: PoolAlert = {
  providerId: 'p1',
  name: 'OpenAI main',
  level: 'low',
  usable: 1,
  enabled: 8,
};

const MEDIA_ALERT: PoolAlert = {
  providerId: 'cp-7',
  name: 'Seedream main',
  level: 'depleted',
  usable: 0,
  enabled: 3,
  capabilityId: 'ai_image',
};

describe('the banner with a media pool in it', () => {
  it('names the upstream together with its capability and links to the capabilities page', () => {
    const html = renderToStaticMarkup(<PoolAlertBanner alerts={[MEDIA_ALERT]} />);
    expect(html).toContain('Pool depleted');
    expect(html).toContain('Seedream main (Images) has no usable key left.');
    expect(html).toContain('href="/console/capabilities"');
    expect(html).toContain('aria-label="Manage upstream Seedream main (Images) on the capabilities page"');
    expect(html).not.toContain('/console/providers/');
  });

  it('keeps an LLM entry pointing at its keys page when both kinds are listed', () => {
    const html = renderToStaticMarkup(<PoolAlertBanner alerts={[LLM_ALERT, MEDIA_ALERT]} />);
    expect(html).toContain('OpenAI main has 1 of 8 enabled keys usable.');
    expect(html).toContain('href="/console/providers/p1"');
    expect(html).toContain('href="/console/capabilities"');
    expect(html.match(/<li\b/g)).toHaveLength(2);
  });

  it('shows the raw id for a capability this console does not know', () => {
    const html = renderToStaticMarkup(
      <PoolAlertBanner alerts={[{ ...MEDIA_ALERT, capabilityId: 'hologram' }]} />,
    );
    expect(html).toContain('Seedream main (hologram)');
  });

  it('renders a low media pool with the count of keys left', () => {
    const low: PoolAlert = { ...MEDIA_ALERT, level: 'low', usable: 1, enabled: 10 };
    const html = renderToStaticMarkup(<PoolAlertBanner alerts={[low]} />);
    expect(html).toContain('Pool low');
    expect(html).toContain('Seedream main (Images) has 1 of 10 enabled keys usable.');
  });
});

describe('the accessible name of a banner link contains the words it shows', () => {
  /** The `aria-label` and the visible text of every link of a markup. */
  function linksOf(html: string): Array<{ label: string; text: string }> {
    return [...html.matchAll(/<a\b[^>]*aria-label="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map((match) => ({
      label: match[1] ?? '',
      text: match[2] ?? '',
    }));
  }

  it('holds_in_english_for_both_kinds_of_pool', () => {
    const links = linksOf(renderToStaticMarkup(<PoolAlertBanner alerts={[LLM_ALERT, MEDIA_ALERT]} />));
    expect(links).toHaveLength(2);
    for (const { label, text } of links) expect(label).toContain(text);
  });

  it('holds_in_chinese_for_both_kinds_of_pool', () => {
    const links = linksOf(renderZh(<PoolAlertBanner alerts={[LLM_ALERT, MEDIA_ALERT]} />));
    expect(links).toHaveLength(2);
    for (const { label, text } of links) expect(label).toContain(text);
  });
});

describe('the banner in Chinese', () => {
  const html = renderZh(<PoolAlertBanner alerts={[LLM_ALERT, MEDIA_ALERT]} />);

  it('translates the region, both levels, the sentences and the links', () => {
    expect(html).toContain(`aria-label="${zh('overview.poolAlert.region')}"`);
    expect(html).toContain(zh('overview.poolAlert.low'));
    expect(html).toContain(zh('overview.poolAlert.depleted'));
    expect(html).toContain(
      zh('overview.poolAlert.lowDetail', { name: 'OpenAI main', usable: 1, enabled: 8 }),
    );
    expect(html).toContain(
      zh('overview.poolAlert.depletedDetail', {
        name: zh('overview.poolAlert.upstreamName', {
          name: 'Seedream main',
          capability: zh('media.cap.aiImage'),
        }),
      }),
    );
    expect(html).toContain(zh('overview.poolAlert.manageKeys'));
    expect(html).toContain(zh('overview.poolAlert.manageUpstream'));
  });

  it('leaves no English sentence of the banner behind', () => {
    const englishCopy = [
      'overview.poolAlert.low',
      'overview.poolAlert.depleted',
      'overview.poolAlert.manageKeys',
      'overview.poolAlert.manageUpstream',
      'overview.poolAlert.region',
    ] as const;
    for (const key of englishCopy) expect(html).not.toContain(en(key));
    expect(html).not.toContain('enabled keys usable');
    expect(html).not.toContain('no usable key left');
  });

  it('still names the pools and uses the same destinations', () => {
    expect(html).toContain('Seedream main');
    expect(html).toContain('href="/console/providers/p1"');
    expect(html).toContain('href="/console/capabilities"');
  });
});

describe('the banner stays quiet and carries no copy of its own', () => {
  it('renders nothing for no alert, an empty list or an older server', () => {
    expect(renderToStaticMarkup(<PoolAlertBanner alerts={[]} />)).toBe('');
    expect(renderToStaticMarkup(<PoolAlertBanner alerts={undefined} />)).toBe('');
    expect(renderZh(<PoolAlertBanner alerts={[]} />)).toBe('');
  });

  it('reads every sentence from the dictionary, not from credential-copy', () => {
    const banner = read('components/console/providers/PoolAlertBanner.tsx');
    expect(banner).toContain('overview.poolAlert.');
    expect(banner).not.toContain('credential-copy');
    expect(read('components/console/credential-copy.ts')).not.toMatch(
      /POOL_LEVEL_LABELS|describePoolAlert/,
    );
  });
});
