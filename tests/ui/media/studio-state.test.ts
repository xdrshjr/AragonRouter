/**
 * The Studio's pure state helpers: quota math, job phases, the expiry countdown, link safety,
 * voice grouping and the "save to my assets" request. Everything takes its clock as an argument,
 * so the rules a member can see are asserted without rendering anything.
 */

import { describe, expect, it } from 'vitest';
import type {
  AssetDto,
  CapabilityQuotaDto,
  JobDto,
} from '@/components/console/capability-types';
import type { SearchItemDto } from '@/components/console/api';
import {
  absoluteAssetUrl,
  assetFileName,
  creditLineOf,
  describeExpiry,
  describeQuota,
  formatResetTime,
  formatBytes,
  formatElapsed,
  groupVoices,
  ingestRequestFor,
  isActiveJob,
  isExpiringSoon,
  isTerminalStatus,
  itemAspectRatio,
  jobElapsedMs,
  mergeById,
  phaseSteps,
  quotaBlock,
  resolvePhase,
  safeHttpUrl,
} from '@/components/console/media/studio-state';

const NOW = 1_700_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function quota(overrides: Partial<CapabilityQuotaDto> = {}): CapabilityQuotaDto {
  return {
    unit: 'image',
    dailyLimit: 20,
    used: 3,
    remaining: 17,
    resetsAt: NOW + HOUR,
    ...overrides,
  };
}

function job(overrides: Partial<JobDto> = {}): JobDto {
  return {
    id: 'job-1',
    capability: 'ai_video',
    status: 'running',
    phase: 'generating',
    model: null,
    params: { promptChars: 5, duration: 5, resolution: '720p', aspectRatio: '16:9', mode: 'description' },
    error: null,
    asset: null,
    createdAt: NOW - 7_000,
    updatedAt: NOW,
    finishedAt: null,
    deadlineAt: NOW + HOUR,
    ...overrides,
  };
}

describe('quota math', () => {
  it('reads an ordinary quota as used over limit with room left', () => {
    const view = describeQuota(quota());
    expect(view).toMatchObject({ used: 3, limit: 20, remaining: 17, tone: 'ok', isExhausted: false });
    expect(view.ratio).toBeCloseTo(0.15);
  });

  it('turns amber from 80 percent and red when nothing is left', () => {
    expect(describeQuota(quota({ used: 16, remaining: 4 })).tone).toBe('warning');
    const spent = describeQuota(quota({ used: 20, remaining: 0 }));
    expect(spent.tone).toBe('exhausted');
    expect(spent.isExhausted).toBe(true);
  });

  it('treats a limit of 0 as unlimited, never as exhausted', () => {
    const view = describeQuota(quota({ dailyLimit: 0, remaining: null, used: 999 }));
    expect(view).toMatchObject({ limit: null, remaining: null, tone: 'unlimited', isExhausted: false });
  });

  it('never reports a negative remainder when the server overshoots', () => {
    const view = describeQuota(quota({ used: 25, remaining: -5 }));
    expect(view.remaining).toBe(0);
    expect(view.isExhausted).toBe(true);
  });

  it('blocks a submit that is exhausted, or that costs more than what is left', () => {
    expect(quotaBlock(quota({ used: 20, remaining: 0 }), 1)).toBe('exhausted');
    expect(quotaBlock(quota({ used: 18, remaining: 2 }), 3)).toBe('insufficient');
    expect(quotaBlock(quota({ used: 18, remaining: 2 }), 2)).toBeNull();
  });

  it('never blocks an unlimited quota', () => {
    expect(quotaBlock(quota({ dailyLimit: 0, remaining: null }), 50)).toBeNull();
  });
});

describe('job phases', () => {
  it('draws a running job on its server phase and the earlier steps as done', () => {
    const steps = phaseSteps(job({ phase: 'downloading' }));
    expect(steps.map((step) => step.state)).toEqual(['done', 'done', 'current', 'pending']);
  });

  it('derives the phase from the status when the server sent none', () => {
    expect(resolvePhase(job({ status: 'queued', phase: null }))).toBe('queued');
    expect(resolvePhase(job({ status: 'running', phase: null }))).toBe('generating');
    expect(resolvePhase(job({ status: 'failed', phase: null }))).toBeNull();
  });

  it('draws every step done once the job succeeded', () => {
    const steps = phaseSteps(job({ status: 'succeeded', phase: 'ready' }));
    expect(steps.every((step) => step.state === 'done')).toBe(true);
  });

  it('marks the step a failed job stopped at instead of leaving it as current', () => {
    const steps = phaseSteps(job({ status: 'failed', phase: 'generating' }));
    expect(steps.map((step) => step.state)).toEqual(['done', 'stopped', 'pending', 'pending']);
  });

  it('knows which statuses end a job', () => {
    for (const status of ['succeeded', 'failed', 'expired', 'cancelled'] as const) {
      expect(isTerminalStatus(status)).toBe(true);
    }
    expect(isTerminalStatus('queued')).toBe(false);
    expect(isActiveJob(job({ status: 'running' }))).toBe(true);
    expect(isActiveJob(job({ status: 'cancelled' }))).toBe(false);
  });

  it('measures elapsed time against now while running and against the end once finished', () => {
    expect(jobElapsedMs(job(), NOW)).toBe(7_000);
    expect(jobElapsedMs(job({ status: 'succeeded', finishedAt: NOW - 2_000 }), NOW + HOUR)).toBe(5_000);
    expect(jobElapsedMs(job({ createdAt: NOW + 5_000 }), NOW)).toBe(0);
  });

  it('formats elapsed time as m:ss and h:mm:ss', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(7_000)).toBe('0:07');
    expect(formatElapsed(65_000)).toBe('1:05');
    expect(formatElapsed(3_723_000)).toBe('1:02:03');
    expect(formatElapsed(-5)).toBe('0:00');
  });
});

describe('the expiry countdown', () => {
  it('counts in days, then hours, then minutes, then "soon"', () => {
    expect(describeExpiry(NOW + 6 * DAY + HOUR, NOW)).toEqual({ kind: 'days', value: 6 });
    expect(describeExpiry(NOW + 5 * HOUR, NOW)).toEqual({ kind: 'hours', value: 5 });
    expect(describeExpiry(NOW + 12 * MINUTE, NOW)).toEqual({ kind: 'minutes', value: 12 });
    expect(describeExpiry(NOW + 30_000, NOW)).toEqual({ kind: 'soon', value: 0 });
  });

  it('says expired at and after the deadline, and never for a kept asset', () => {
    expect(describeExpiry(NOW, NOW).kind).toBe('expired');
    expect(describeExpiry(NOW - 1, NOW).kind).toBe('expired');
    expect(describeExpiry(null, NOW).kind).toBe('never');
  });

  it('warns inside the last day only', () => {
    expect(isExpiringSoon(NOW + 23 * HOUR, NOW)).toBe(true);
    expect(isExpiringSoon(NOW + 2 * DAY, NOW)).toBe(false);
    expect(isExpiringSoon(null, NOW)).toBe(false);
  });
});

describe('link safety', () => {
  it('accepts http and https and nothing else', () => {
    expect(safeHttpUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeHttpUrl('http://example.com')).toBe('http://example.com');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('JaVaScRiPt:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
    expect(safeHttpUrl('//evil.example/x')).toBeNull();
    expect(safeHttpUrl('/relative/path')).toBeNull();
    expect(safeHttpUrl('')).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
    expect(safeHttpUrl(undefined)).toBeNull();
  });

  it('builds the absolute link of a same-origin asset path and leaves other URLs alone', () => {
    expect(absoluteAssetUrl('/api/v1/media/assets/a1', 'https://relay.example')).toBe(
      'https://relay.example/api/v1/media/assets/a1',
    );
    expect(absoluteAssetUrl('https://cdn.example/x', 'https://relay.example')).toBe(
      'https://cdn.example/x',
    );
    expect(absoluteAssetUrl('/api/v1/media/assets/a1', '')).toBe('/api/v1/media/assets/a1');
  });
});

describe('asset helpers', () => {
  const asset: AssetDto = {
    id: 'asset-1',
    kind: 'image',
    mime: 'image/png',
    bytes: 1_500_000,
    width: 1024,
    height: 768,
    durationMs: null,
    url: '/api/v1/media/assets/asset-1',
    title: 'Sunset: over / the sea?',
    origin: 'generated',
    createdAt: NOW,
    expiresAt: null,
    attribution: null,
  };

  it('names a download after its title with a safe extension, else after its id', () => {
    expect(assetFileName(asset)).toBe('Sunset-over-the-sea.png');
    expect(assetFileName({ ...asset, title: null, mime: 'video/mp4', kind: 'video' })).toBe(
      'asset-1.mp4',
    );
    expect(assetFileName({ ...asset, title: null, mime: 'audio/unknown', kind: 'audio' })).toBe(
      'asset-1.mp3',
    );
  });

  it('formats sizes without a locale', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1_500_000)).toBe('1.4 MB');
    expect(formatBytes(Number.NaN)).toBe('0 B');
  });

  it('merges a page without repeating an entry the keyset window repeated', () => {
    const merged = mergeById([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]);
    expect(merged.map((entry) => entry.id)).toEqual(['a', 'b', 'c']);
  });
});

describe('voices', () => {
  const voices = [
    { id: 'zh_f_1', label: 'Alpha', category: 'General', language: 'zh-CN' },
    { id: 'zh_m_2', label: 'Beta', category: 'General', language: 'zh-CN' },
    { id: 'zh_f_3', label: 'Gamma', category: 'Story', language: 'zh-CN' },
    { id: 'en_m_4', label: 'Delta', category: 'General', language: 'en-US' },
  ];

  it('groups by language then category in the order the limits list them', () => {
    const groups = groupVoices(voices, '');
    expect(groups.map((group) => group.key)).toEqual([
      'zh-CN|General',
      'zh-CN|Story',
      'en-US|General',
    ]);
    expect(groups[0]?.voices.map((voice) => voice.id)).toEqual(['zh_f_1', 'zh_m_2']);
  });

  it('searches the label, the id and the category without regard to case', () => {
    expect(groupVoices(voices, 'GAMMA').flatMap((group) => group.voices.map((v) => v.id))).toEqual([
      'zh_f_3',
    ]);
    expect(groupVoices(voices, 'en_m').flatMap((group) => group.voices.length)).toEqual([1]);
    expect(groupVoices(voices, 'story')).toHaveLength(1);
    expect(groupVoices(voices, 'nothing like this')).toEqual([]);
  });
});

describe('saving a catalogue result', () => {
  const item: SearchItemDto = {
    id: 'p1',
    title: 'Mountain',
    description: null,
    width: 800,
    height: 600,
    durationMs: null,
    color: null,
    thumbUrl: 'https://cdn.example/t.jpg',
    previewUrl: null,
    downloadUrl: 'https://cdn.example/full.jpg',
    authorName: 'Ada',
    authorUrl: null,
    pageUrl: 'https://example.com/p1',
    downloadLocation: 'https://api.example/p1/download',
    tags: [],
    license: null,
    waveformUrl: null,
  };

  it('builds the ingest body with the credit line, its link and the download ping', () => {
    expect(ingestRequestFor(item, 'https://example.com')).toEqual({
      sourceUrl: 'https://cdn.example/full.jpg',
      attribution: { text: 'Mountain - Ada', url: 'https://example.com/p1' },
      downloadLocation: 'https://api.example/p1/download',
    });
  });

  it('refuses an entry with no downloadable http link', () => {
    expect(ingestRequestFor({ ...item, downloadUrl: null }, null)).toBeNull();
    expect(ingestRequestFor({ ...item, downloadUrl: 'javascript:alert(1)' }, null)).toBeNull();
  });

  it('drops a credit link or a ping target that is not http(s) instead of failing the save', () => {
    const request = ingestRequestFor(
      { ...item, pageUrl: 'javascript:alert(1)', downloadLocation: 'data:text/plain,x' },
      'data:text/html,x',
    );
    expect(request).toEqual({
      sourceUrl: 'https://cdn.example/full.jpg',
      attribution: { text: 'Mountain - Ada' },
    });
  });

  it('falls back to the page-level credit link when the entry has none of its own', () => {
    const request = ingestRequestFor({ ...item, pageUrl: null }, 'https://catalogue.example/credit');
    expect(request?.attribution?.url).toBe('https://catalogue.example/credit');
  });

  it('caps the credit line and reads the aspect ratio only when both sides are known', () => {
    expect(creditLineOf({ ...item, title: 'x'.repeat(500) }).length).toBe(200);
    expect(itemAspectRatio(item)).toBeCloseTo(800 / 600);
    expect(itemAspectRatio({ ...item, width: null })).toBeNull();
    expect(itemAspectRatio({ ...item, height: 0 })).toBeNull();
  });
});

describe('formatResetTime (AC-35)', () => {
  /** The next UTC midnight after the fixture clock: 2023-11-15 00:00 UTC. */
  const WINTER_MIDNIGHT = Date.UTC(2023, 10, 15);
  /** A summer one, when Los Angeles is on daylight saving time: 2023-07-15 00:00 UTC. */
  const SUMMER_MIDNIGHT = Date.UTC(2023, 6, 15);

  it('says 08:00 for a member in Shanghai, where UTC midnight is breakfast', () => {
    expect(formatResetTime(WINTER_MIDNIGHT, 'zh-CN', 'Asia/Shanghai')).toBe('08:00');
    expect(formatResetTime(WINTER_MIDNIGHT, 'en', 'Asia/Shanghai')).toBe('08:00');
  });

  it('follows the time zone through daylight saving time', () => {
    expect(formatResetTime(WINTER_MIDNIGHT, 'en', 'America/Los_Angeles')).toBe('16:00');
    expect(formatResetTime(SUMMER_MIDNIGHT, 'en', 'America/Los_Angeles')).toBe('17:00');
  });

  it('keeps UTC midnight as 00:00 for a member in UTC, in either language', () => {
    expect(formatResetTime(WINTER_MIDNIGHT, 'en', 'UTC')).toBe('00:00');
    expect(formatResetTime(WINTER_MIDNIGHT, 'zh-CN', 'UTC')).toBe('00:00');
  });

  it('is null for an instant that is not set', () => {
    expect(formatResetTime(0, 'en', 'UTC')).toBeNull();
    expect(formatResetTime(-5, 'en', 'UTC')).toBeNull();
    expect(formatResetTime(Number.NaN, 'en', 'UTC')).toBeNull();
  });
});
