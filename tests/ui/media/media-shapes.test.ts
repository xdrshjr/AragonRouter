/**
 * The Studio's shape readers tolerate a payload that is older or newer than the console: they
 * refuse only what they cannot address (an id, a URL, a status) and default everything optional,
 * so a drifted field is one blank value, never a blank page (lesson L-2).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, listMediaCapabilities, listMyMediaAssets } from '@/components/console/api';
import {
  normalizeAsset,
  normalizeCancelResult,
  normalizeCapability,
  normalizeImageResult,
  normalizeIngestResult,
  normalizeJob,
  normalizeJobEnvelope,
  normalizeSearchPage,
  normalizeSpeechResult,
} from '@/components/console/api/media-shapes';

afterEach(() => {
  vi.unstubAllGlobals();
});

const MINIMAL_ASSET = { id: 'a1', kind: 'image', url: '/api/v1/media/assets/a1' };

describe('assets', () => {
  it('fills every optional field of a minimal asset with a safe default', () => {
    expect(normalizeAsset(MINIMAL_ASSET)).toEqual({
      id: 'a1',
      kind: 'image',
      mime: '',
      bytes: 0,
      width: null,
      height: null,
      durationMs: null,
      url: '/api/v1/media/assets/a1',
      title: null,
      origin: 'generated',
      createdAt: 0,
      expiresAt: null,
      attribution: null,
    });
  });

  it('keeps what the server sent', () => {
    const asset = normalizeAsset({
      ...MINIMAL_ASSET,
      mime: 'image/png',
      bytes: 10,
      width: 4,
      height: 3,
      title: '  Lake  ',
      origin: 'ingest',
      expiresAt: 99,
      attribution: { source: 's', text: 'Credit', url: 'https://example.com' },
    });
    expect(asset).toMatchObject({
      mime: 'image/png',
      bytes: 10,
      width: 4,
      height: 3,
      title: 'Lake',
      origin: 'ingest',
      expiresAt: 99,
      attribution: { source: 's', text: 'Credit', url: 'https://example.com' },
    });
  });

  it('refuses an asset it cannot address, show or open', () => {
    for (const bad of [null, 'x', [], {}, { ...MINIMAL_ASSET, id: '' }, { ...MINIMAL_ASSET, url: 7 }, { ...MINIMAL_ASSET, kind: 'pdf' }]) {
      expect(() => normalizeAsset(bad), JSON.stringify(bad)).toThrow(ApiError);
    }
  });

  it('degrades an unknown origin and a malformed attribution instead of failing', () => {
    expect(normalizeAsset({ ...MINIMAL_ASSET, origin: 'future' }).origin).toBe('generated');
    expect(normalizeAsset({ ...MINIMAL_ASSET, attribution: 'oops' }).attribution).toBeNull();
    expect(normalizeAsset({ ...MINIMAL_ASSET, attribution: {} }).attribution).toBeNull();
  });

  it('reads the ingest envelope', () => {
    expect(normalizeIngestResult({ asset: MINIMAL_ASSET }).id).toBe('a1');
    expect(() => normalizeIngestResult({})).toThrow(ApiError);
  });
});

describe('jobs', () => {
  const MINIMAL_JOB = { id: 'j1', status: 'running' };

  it('fills a minimal job', () => {
    expect(normalizeJob(MINIMAL_JOB)).toMatchObject({
      id: 'j1',
      status: 'running',
      phase: null,
      model: null,
      error: null,
      asset: null,
      finishedAt: null,
      createdAt: 0,
      updatedAt: 0,
      params: { promptChars: 0, duration: null, resolution: null, aspectRatio: null, mode: null },
    });
  });

  it('reads the prompt length from the prompt when the server only sent the prompt', () => {
    const job = normalizeJob({ ...MINIMAL_JOB, params: { prompt: 'abcd', duration: 5 } });
    expect(job.params).toMatchObject({ prompt: 'abcd', promptChars: 4, duration: 5 });
  });

  it('refuses a status the Studio would draw as the wrong phase and poll forever', () => {
    expect(() => normalizeJob({ ...MINIMAL_JOB, status: 'paused' })).toThrow(ApiError);
    expect(() => normalizeJob({ id: '', status: 'queued' })).toThrow(ApiError);
    expect(() => normalizeJob(null)).toThrow(ApiError);
  });

  it('degrades an unknown phase to null and keeps an unknown error code as text', () => {
    expect(normalizeJob({ ...MINIMAL_JOB, phase: 'rendering' }).phase).toBeNull();
    const job = normalizeJob({
      ...MINIMAL_JOB,
      status: 'failed',
      error: { code: 'brand_new_code', message: 'x' },
    });
    expect(job.error).toEqual({ code: 'brand_new_code', message: 'x' });
    expect(normalizeJob({ ...MINIMAL_JOB, error: { message: 'no code' } }).error).toBeNull();
  });

  it('normalises the nested asset and refuses a broken one', () => {
    const job = normalizeJob({ ...MINIMAL_JOB, status: 'succeeded', asset: MINIMAL_ASSET });
    expect(job.asset?.id).toBe('a1');
    expect(() => normalizeJob({ ...MINIMAL_JOB, asset: { id: 'x' } })).toThrow(ApiError);
  });

  it('reads the {job} envelope and the cancellation answer', () => {
    expect(normalizeJobEnvelope({ job: MINIMAL_JOB }).id).toBe('j1');
    expect(() => normalizeJobEnvelope({})).toThrow(ApiError);
    const cancelled = normalizeCancelResult({ job: { ...MINIMAL_JOB, status: 'cancelled' } });
    expect(cancelled).toMatchObject({ upstreamStillRunning: true, notice: null });
    expect(
      normalizeCancelResult({ job: MINIMAL_JOB, upstreamStillRunning: false, notice: ' still billed ' }),
    ).toMatchObject({ upstreamStillRunning: false, notice: 'still billed' });
  });
});

describe('capabilities', () => {
  it('skips an id this console does not know', () => {
    expect(normalizeCapability({ id: 'ai_hologram' })).toBeNull();
    expect(normalizeCapability(null)).toBeNull();
    expect(normalizeCapability('ai_image')).toBeNull();
  });

  it('fills a minimal capability with the quota unit of its id', () => {
    const capability = normalizeCapability({ id: 'tts', available: true });
    expect(capability).toMatchObject({
      id: 'tts',
      kind: 'stream',
      available: true,
      unavailableReason: null,
      limits: {},
      quota: { unit: 'thousand_chars', dailyLimit: 0, used: 0, remaining: null },
    });
  });

  it('reads an unavailable capability with a reason, and defaults a missing one to "not set up"', () => {
    expect(
      normalizeCapability({ id: 'ai_image', available: false, unavailableReason: 'tier_denied' })?.unavailableReason,
    ).toBe('tier_denied');
    expect(normalizeCapability({ id: 'ai_image', available: false })?.unavailableReason).toBe(
      'capability_not_configured',
    );
    expect(
      normalizeCapability({ id: 'ai_image', available: false, unavailableReason: 'weird' })?.unavailableReason,
    ).toBe('capability_not_configured');
  });

  it('drops a reason on an available capability, and treats limits that are not an object as empty', () => {
    const capability = normalizeCapability({
      id: 'ai_image',
      available: true,
      unavailableReason: 'tier_denied',
      limits: ['x'],
    });
    expect(capability?.unavailableReason).toBeNull();
    expect(capability?.limits).toEqual({});
  });

  it('computes no remainder for an unlimited quota and never a negative one', () => {
    expect(
      normalizeCapability({ id: 'ai_image', quota: { dailyLimit: 0, used: 5, remaining: 7 } })?.quota.remaining,
    ).toBeNull();
    expect(
      normalizeCapability({ id: 'ai_image', quota: { dailyLimit: 5, used: 9, remaining: -4 } })?.quota.remaining,
    ).toBe(0);
  });

  it('ignores an unknown capability in the list instead of failing the whole page', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({ data: [{ id: 'ai_image', available: true }, { id: 'ai_hologram' }, null] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const list = await listMediaCapabilities();
    expect(list.map((capability) => capability.id)).toEqual(['ai_image']);
  });
});

describe('generation results', () => {
  it('reads a batch and drops malformed error entries', () => {
    const result = normalizeImageResult({
      assets: [MINIMAL_ASSET],
      failed: 2,
      errors: [{ code: 'content_rejected', message: 'm' }, { message: 'no code' }, 'x', null],
      model: 'm1',
      latencyMs: 42,
    });
    expect(result).toMatchObject({ failed: 2, model: 'm1', latencyMs: 42 });
    expect(result.assets).toHaveLength(1);
    expect(result.errors).toEqual([{ code: 'content_rejected', message: 'm' }]);
  });

  it('defaults a bare result', () => {
    expect(normalizeImageResult({})).toEqual({ assets: [], failed: 0, errors: [], model: null, latencyMs: 0 });
    expect(normalizeImageResult({ failed: -3 }).failed).toBe(0);
  });

  it('refuses a batch containing an asset it cannot show', () => {
    expect(() => normalizeImageResult({ assets: [{ id: 'x' }] })).toThrow(ApiError);
  });

  it('reads a speech result', () => {
    expect(normalizeSpeechResult({ asset: { ...MINIMAL_ASSET, kind: 'audio' }, voice: 'v1', durationMs: 900 })).toMatchObject({
      voice: 'v1',
      durationMs: 900,
    });
    expect(normalizeSpeechResult({ asset: { ...MINIMAL_ASSET, kind: 'audio' } })).toMatchObject({
      voice: null,
      durationMs: null,
    });
    expect(() => normalizeSpeechResult({})).toThrow(ApiError);
  });
});

describe('search pages', () => {
  it('flattens an item and stringifies a numeric id', () => {
    const page = normalizeSearchPage({
      items: [
        {
          id: 1001,
          name: 'rain.wav',
          durationMs: 4500,
          tags: ['rain', 7, ''],
          author: { name: 'Cy', url: 'https://example.com/cy' },
          previewUrl: 'https://cdn.example/p.mp3',
          downloadUrl: 'https://cdn.example/d.wav',
          license: 'CC0',
          waveformUrl: 'https://cdn.example/w.png',
        },
      ],
      total: 30,
      hasMore: true,
      nextCursor: 'c2',
      attribution: { source: 's', text: 'Credit', url: 'https://example.com' },
    });
    expect(page.items[0]).toMatchObject({
      id: '1001',
      title: 'rain.wav',
      durationMs: 4500,
      tags: ['rain'],
      authorName: 'Cy',
      authorUrl: 'https://example.com/cy',
      license: 'CC0',
    });
    expect(page).toMatchObject({ total: 30, hasMore: true, nextCursor: 'c2' });
    expect(page.attribution?.text).toBe('Credit');
  });

  it('drops an entry without an id instead of failing the page', () => {
    const page = normalizeSearchPage({ items: [{ name: 'no id' }, null, 'x', { id: 'ok' }] });
    expect(page.items.map((entry) => entry.id)).toEqual(['ok']);
  });

  it('claims more pages only when there is a cursor to follow', () => {
    expect(normalizeSearchPage({ items: [], hasMore: true, nextCursor: null }).hasMore).toBe(false);
    expect(normalizeSearchPage({ items: [], hasMore: true, nextCursor: '  ' }).hasMore).toBe(false);
    expect(normalizeSearchPage({ items: [], hasMore: false, nextCursor: 'c' }).hasMore).toBe(false);
  });

  it('defaults a bare page and keeps a missing credit as null (the footer then says its fallback)', () => {
    expect(normalizeSearchPage({})).toEqual({
      items: [],
      total: 0,
      hasMore: false,
      nextCursor: null,
      attribution: null,
    });
  });

  it('keeps a credit link of any scheme as data - the footer is what whitelists it', () => {
    const page = normalizeSearchPage({
      items: [],
      attribution: { source: 's', text: 't', url: 'javascript:alert(1)' },
    });
    expect(page.attribution?.url).toBe('javascript:alert(1)');
  });
});

describe('the member lists', () => {
  it('refuses a list entry nobody can key', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ data: [{ kind: 'image', url: '/x' }], nextCursor: null }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    await expect(listMyMediaAssets()).rejects.toMatchObject({ kind: 'protocol' });
  });

  it('sends only the filters that mean something', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ data: [], nextCursor: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    await listMyMediaAssets();
    await listMyMediaAssets({ kind: '', limit: 0, cursor: '  ' });
    await listMyMediaAssets({ kind: 'audio', limit: 500, cursor: 'abc' });
    expect(urls).toEqual([
      '/api/me/media/assets',
      '/api/me/media/assets',
      '/api/me/media/assets?kind=audio&cursor=abc&limit=100',
    ]);
  });
});
