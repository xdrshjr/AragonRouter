/**
 * The media plane in the existing log and overview screens: a capability badge on media rows, a
 * "capability" filter that sends `capability=`, and a usage card from `byCapability` that is
 * hidden when the payload has none. Contract half: the console client against the REAL
 * `/api/admin/logs`, `/api/admin/stats` and `/api/me/logs` handlers.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getMyLogs,
  getStats,
  listLogs,
} from '@/components/console/api';
import { CapabilityBadge } from '@/components/console/media/CapabilityBadge';
import { CapabilityFilterField } from '@/components/console/media/CapabilityFilterField';
import { CapabilityUsageCard } from '@/components/console/media/CapabilityUsageCard';
import { LogDetailList, LogTable } from '@/components/console/LogTable';
import {
  buildLogsQuery,
  filtersChanged,
  normalizeCapabilityFilter,
} from '@/components/console/log-query';
import type { RequestLogPublic, StatsByCapability } from '@/components/console/types';
import { closeDb, execute } from '@/lib/db';
import { insertRequestLog } from '@/lib/logs';
import { logMediaRequest } from '@/lib/media/logging';
import {
  beginMediaApiTest,
  issueKey,
  makeAdministrator,
  makeMember,
  type Account,
  type MediaApiWorld,
} from '../../unit/media/api/fixtures';
import { en, renderZh } from '../support/i18n';
import { attrOf, openTags, textOf } from './support/html';
import { createMediaHarness, type MediaHarness } from './support/media-harness';

function row(overrides: Partial<RequestLogPublic> = {}): RequestLogPublic {
  return {
    id: 'log-1',
    createdAt: '2025-01-02T03:04:05.000Z',
    protocol: 'media',
    path: '/api/v1/media/images/generations',
    model: 'some-model',
    upstream: null,
    status: 200,
    latencyMs: 1200,
    inputTokens: null,
    outputTokens: null,
    apiKeyId: null,
    error: null,
    stream: false,
    capability: 'ai_image',
    ...overrides,
  };
}

describe('the capability query', () => {
  it('sends capability= and nothing for an empty or malformed value', () => {
    expect(buildLogsQuery({ capability: 'ai_image' })).toBe('?capability=ai_image');
    expect(buildLogsQuery({ capability: '' })).toBe('');
    expect(buildLogsQuery({ capability: '  ' })).toBe('');
    expect(buildLogsQuery({ capability: 'Bad Value!' })).toBe('');
    expect(buildLogsQuery({ status: '200', capability: 'tts' })).toBe('?status=200&capability=tts');
  });

  it('keeps the old query strings byte for byte when no capability is asked for', () => {
    expect(buildLogsQuery({ limit: 50, status: '500', model: 'm' })).toBe('?limit=50&status=500&model=m');
    expect(buildLogsQuery()).toBe('');
  });

  it('normalises like the other filters', () => {
    expect(normalizeCapabilityFilter(' ai_video ')).toBe('ai_video');
    expect(normalizeCapabilityFilter(null)).toBe('');
    expect(normalizeCapabilityFilter(undefined)).toBe('');
    expect(normalizeCapabilityFilter('x'.repeat(40))).toBe('');
  });

  it('restarts the table when only the capability changed', () => {
    const base = { status: '', model: '' };
    expect(filtersChanged(base, { ...base, capability: 'ai_image' })).toBe(true);
    expect(filtersChanged({ ...base, capability: 'tts' }, { ...base, capability: 'tts' })).toBe(false);
    expect(filtersChanged(base, base)).toBe(false);
    expect(filtersChanged(base, { ...base, capability: '' })).toBe(false);
  });
});

describe('the log table', () => {
  it('marks a media row with its capability and leaves a relay row alone', () => {
    const html = renderToStaticMarkup(
      <LogTable
        rows={[row(), row({ id: 'log-2', protocol: 'anthropic', capability: undefined, model: 'claude' })]}
      />,
    );
    expect(openTags(html, 'span').filter((tag) => attrOf(tag, 'data-capability') !== null)).toHaveLength(1);
    expect(html).toContain('data-capability="ai_image"');
    expect(textOf(html)).toContain('Images');
    expect(textOf(html)).toContain('media');
  });

  it('renders no badge and no extra cell for rows without a capability', () => {
    const html = renderToStaticMarkup(<LogTable rows={[row({ capability: null, protocol: 'openai' })]} />);
    expect(html).not.toContain('data-capability');
  });

  it('shows the capability row in the details of a media call only', () => {
    const media = renderToStaticMarkup(<LogDetailList row={row()} />);
    expect(textOf(media)).toContain('Capability');
    expect(media).toContain('data-capability="ai_image"');
    const relay = renderToStaticMarkup(<LogDetailList row={row({ capability: undefined, protocol: 'openai' })} />);
    expect(textOf(relay)).not.toContain('Capability');
  });

  it('shows the failure sentence of an administrator row and none for a member row', () => {
    // The code alone cannot answer "did this call leave the host?" - that is the operator's
    // first question after a failed media call, and the address is only in the sentence.
    const sentence = 'no HTTP answer: fetch failed: connect ETIMEDOUT 180.184.47.154:443';
    const admin = renderToStaticMarkup(
      <LogDetailList
        showCredential
        row={row({ status: 502, error: 'unreachable', errorDetail: sentence })}
      />,
    );
    expect(textOf(admin)).toContain('Error detail');
    expect(textOf(admin)).toContain('connect ETIMEDOUT 180.184.47.154:443');

    // The member view of an ordinary failed row: the code stays, the sentence never appears.
    const member = renderToStaticMarkup(
      <LogDetailList row={row({ status: 502, error: 'unreachable' })} />,
    );
    expect(textOf(member)).toContain('unreachable');
    expect(textOf(member)).not.toContain('Error detail');
  });

  it('names the capability in the member language', () => {
    expect(textOf(renderZh(<CapabilityBadge capability="tts" />))).toContain('语音');
    expect(renderToStaticMarkup(<CapabilityBadge capability={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<CapabilityBadge capability="" />)).toBe('');
  });

  it('shows an unknown capability id as it is instead of hiding the row', () => {
    expect(textOf(renderToStaticMarkup(<CapabilityBadge capability="ai_hologram" />))).toBe(' ai_hologram ');
  });
});

describe('the capability filter field', () => {
  it('offers "any" and the six capabilities, labelled for assistive technology', () => {
    const html = renderToStaticMarkup(<CapabilityFilterField value="" onChange={() => undefined} />);
    expect(html).toContain(`aria-label="${en('media.logs.capabilityAria')}"`);
    const options = [...html.matchAll(/<option value="([^"]*)"/g)].map((match) => match[1]);
    expect(options).toEqual(['', 'ai_image', 'ai_video', 'tts', 'image_search', 'video_search', 'audio_search']);
    expect(textOf(html)).toContain(en('media.logs.capabilityAny'));
  });

  it('selects the active capability', () => {
    const html = renderToStaticMarkup(<CapabilityFilterField value="tts" onChange={() => undefined} />);
    expect(html).toMatch(/<option value="tts" selected="">/);
  });
});

describe('the overview usage card', () => {
  const rows: StatsByCapability[] = [
    { capability: 'ai_image', requests: 1200, errors: 3, units: 2400, p50LatencyMs: 4200 },
    { capability: 'tts', requests: 9, errors: 0, units: null, p50LatencyMs: null },
  ];

  /** The cells of the row headed by `name`, in column order. */
  function cellsOf(html: string, name: string): string[] {
    const body = html.slice(html.indexOf('<tbody'));
    const line = body.split('</tr>').find((chunk) => textOf(chunk).trim().startsWith(name)) ?? '';
    return [...line.matchAll(/<(?:td|th)[^>]*>(.*?)<\/(?:td|th)>/g)].map((cell) =>
      textOf(cell[1] ?? '').trim(),
    );
  }

  it('is hidden when the payload has no byCapability, or an empty one', () => {
    expect(renderToStaticMarkup(<CapabilityUsageCard rows={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<CapabilityUsageCard rows={[]} />)).toBe('');
  });

  it('lists calls, errors and the median latency per capability', () => {
    const html = renderToStaticMarkup(<CapabilityUsageCard rows={rows} />);
    expect(textOf(html)).toContain(en('media.overview.title'));
    for (const heading of ['Calls', 'Errors', 'Median latency']) expect(textOf(html)).toContain(heading);
    expect(textOf(html)).toContain('Images');
    expect(textOf(html)).toContain('Speech');
    expect(textOf(html)).toContain('1,200');
    expect(html).toContain('aria-label="Media capability usage"');
  });

  it('has row headers for assistive technology and is translated', () => {
    const html = renderZh(<CapabilityUsageCard rows={rows} />);
    expect(html).toContain('scope="row"');
    expect(textOf(html)).toContain('媒体能力');
    expect(textOf(html)).toContain('延迟中位数');
  });

  describe('the usage column (W3-5 a)', () => {
    it('shows the consumed units with the unit of the capability, and a dash when unknown', () => {
      const html = renderToStaticMarkup(<CapabilityUsageCard rows={rows} />);

      expect(textOf(html)).toContain(en('media.overview.units'));
      expect(cellsOf(html, 'Images')).toEqual(['Images', '1,200', '3', '2,400 images', '4.20 s']);
      expect(cellsOf(html, 'Speech')).toEqual(['Speech', '9', '0', '—', '—']);
    });

    it('names the unit in Chinese too', () => {
      const html = renderZh(<CapabilityUsageCard rows={rows} />);

      expect(textOf(html)).toContain('用量');
      expect(textOf(html)).toContain('2,400 张图片');
    });

    it.each([
      ['ai_image', 'media.overview.unitsImage', 'images', '张图片'],
      ['ai_video', 'media.overview.unitsVideo', 'videos', '条视频'],
      ['tts', 'media.overview.unitsThousandChars', 'k chars', '千字'],
      ['image_search', 'media.overview.unitsSearch', 'searches', '次检索'],
      ['video_search', 'media.overview.unitsSearch', 'searches', '次检索'],
      ['audio_search', 'media.overview.unitsSearch', 'searches', '次检索'],
    ] as const)('names the unit of %s in both languages', (capability, key, english, chinese) => {
      const one: StatsByCapability[] = [
        { capability, requests: 1, errors: 0, units: 7, p50LatencyMs: 10 },
      ];

      expect(en(key)).toBe(english);
      expect(textOf(renderToStaticMarkup(<CapabilityUsageCard rows={one} />))).toContain(
        `7 ${english}`,
      );
      expect(textOf(renderZh(<CapabilityUsageCard rows={one} />))).toContain(`7 ${chinese}`);
    });

    it('shows a bare number for a capability this console has no unit name for', () => {
      const unknown: StatsByCapability[] = [
        { capability: 'future_cap', requests: 1, errors: 0, units: 5, p50LatencyMs: 10 },
      ];

      const html = renderToStaticMarkup(<CapabilityUsageCard rows={unknown} />);

      expect(cellsOf(html, 'future_cap')).toEqual(['future_cap', '1', '0', '5', '10 ms']);
    });
  });
});

describe('where the screens mount them', () => {
  it('mounts the usage card on the overview and the filter on both log panels', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = (file: string) => readFileSync(join(process.cwd(), 'src/components/console', file), 'utf8');
    expect(src('OverviewPanel.tsx')).toContain('<CapabilityUsageCard rows={stats.data?.byCapability} />');
    const logs = src('LogsPanel.tsx');
    expect(logs.match(/<CapabilityFilterField /g)).toHaveLength(2);
    expect(logs).toContain('capability: normalizeCapabilityFilter(capability),');
    expect(logs).toContain('capability: normalizeCapabilityFilter(capability) || null,');
  });
});

/* ------------------------------------------------------------------ the real handlers */

describe('against the real log and stats handlers', () => {
  let world: MediaApiWorld;
  let harness: MediaHarness;
  let alice: Account;
  let admin: Account;
  let aliceKeyId: string;

  beforeAll(() => {
    world = beginMediaApiTest();
    alice = makeMember('logs-alice');
    admin = makeAdministrator();
    aliceKeyId = issueKey(alice.user).id;
  });

  afterAll(() => {
    world.dispose();
    closeDb();
  });

  beforeEach(() => {
    world.resetTraffic();
    execute('DELETE FROM request_logs');
    harness = createMediaHarness(world, admin.cookie.cookie ?? null);
    vi.stubGlobal('fetch', harness.fetch);
    logMediaRequest({
      path: '/api/v1/media/images/generations',
      capability: 'ai_image',
      caller: { userId: alice.user.id, apiKeyId: null },
      status: 200,
      latencyMs: 300,
      model: 'real-image-model',
      assetId: 'asset-1',
    });
    logMediaRequest({
      path: '/api/v1/media/audio/speech',
      capability: 'tts',
      caller: { userId: alice.user.id, apiKeyId: null },
      status: 500,
      latencyMs: 900,
      error: 'upstream_unavailable',
    });
    insertRequestLog({
      protocol: 'anthropic',
      path: '/api/v1/messages',
      model: 'claude-sonnet-4-5',
      status: 200,
      latencyMs: 120,
      inputTokens: 5,
      outputTokens: 7,
      apiKeyId: aliceKeyId,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('filters the administrator log by capability and carries the capability on the row', async () => {
    const all = await listLogs({});
    expect(all.data).toHaveLength(3);
    const images = await listLogs({ capability: 'ai_image' });
    expect(images.data).toHaveLength(1);
    expect(images.data[0]).toMatchObject({ protocol: 'media', capability: 'ai_image', assetId: 'asset-1' });
    expect(harness.calls.at(-1)?.path).toBe('/api/admin/logs');
  });

  it('reads the member own log including a media row, and filters it by capability', async () => {
    harness.setCookie(alice.cookie.cookie ?? null);
    const mine = await getMyLogs({});
    expect(mine.data.map((entry) => entry.protocol).sort()).toEqual(['anthropic', 'media', 'media']);
    const tts = await getMyLogs({ capability: 'tts' });
    expect(tts.data).toHaveLength(1);
    expect(tts.data[0]).toMatchObject({ protocol: 'media', capability: 'tts', status: 500 });
  });

  it('keeps the shape of a relay row exactly: no capability fields appear on it', async () => {
    harness.setCookie(alice.cookie.cookie ?? null);
    const mine = await getMyLogs({});
    const relay = mine.data.find((entry) => entry.protocol === 'anthropic');
    expect(relay).toBeDefined();
    expect(Object.keys(relay ?? {})).not.toContain('capability');
    expect(Object.keys(relay ?? {})).not.toContain('jobId');
  });

  it('does not show a member the rows of somebody else', async () => {
    const bob = makeMember('logs-bob');
    harness.setCookie(bob.cookie.cookie ?? null);
    expect((await getMyLogs({})).data).toEqual([]);
  });

  it('adds byCapability to the stats once a media call exists, and omits it before', async () => {
    const stats = await getStats('24h');
    expect(stats.byCapability?.map((entry) => entry.capability).sort()).toEqual(['ai_image', 'tts']);
    const image = stats.byCapability?.find((entry) => entry.capability === 'ai_image');
    expect(image).toMatchObject({ requests: 1, errors: 0, p50LatencyMs: 300 });
    const speech = stats.byCapability?.find((entry) => entry.capability === 'tts');
    expect(speech).toMatchObject({ requests: 1, errors: 1 });
    // The relay model table is not polluted by media rows.
    expect(stats.byModel.map((entry) => entry.model)).toEqual(['claude-sonnet-4-5']);

    execute("DELETE FROM request_logs WHERE protocol = 'media'");
    const relayOnly = await getStats('24h');
    expect(relayOnly.byCapability).toBeUndefined();
  });
});
