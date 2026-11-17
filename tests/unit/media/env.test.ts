import { afterEach, describe, expect, it } from 'vitest';
import * as env from '@/lib/env';

interface NumericCase {
  variable: string;
  read: () => number;
  fallback: number;
  min: number;
  max: number;
  /** Multiplier from the variable's unit to what the getter returns (MiB -> bytes, ...). */
  unit: number;
}

const MIB = 1024 * 1024;

const NUMERIC_CASES: readonly NumericCase[] = [
  { variable: 'MEDIA_ASSET_MAX_BYTES_MB', read: env.getMediaAssetMaxBytes, fallback: 256, min: 1, max: 2048, unit: MIB },
  { variable: 'MEDIA_USER_STORAGE_MB', read: env.getMediaUserStorageBytes, fallback: 2048, min: 0, max: 1_048_576, unit: MIB },
  { variable: 'MEDIA_ASSET_RETENTION_DAYS', read: env.getMediaAssetRetentionDays, fallback: 30, min: 0, max: 3650, unit: 1 },
  { variable: 'MEDIA_AUDIO_RETENTION_DAYS', read: env.getMediaAudioRetentionDays, fallback: 7, min: 0, max: 3650, unit: 1 },
  { variable: 'MEDIA_PURGE_GRACE_DAYS', read: env.getMediaPurgeGraceDays, fallback: 7, min: 0, max: 365, unit: 1 },
  { variable: 'MEDIA_JOB_RETENTION_DAYS', read: env.getMediaJobRetentionDays, fallback: 30, min: 1, max: 3650, unit: 1 },
  { variable: 'MEDIA_MAX_PROVIDER_ATTEMPTS', read: env.getMediaMaxProviderAttempts, fallback: 3, min: 1, max: 6, unit: 1 },
  { variable: 'MEDIA_MAX_INFLIGHT_PER_CALLER', read: env.getMediaMaxInflightPerCaller, fallback: 2, min: 1, max: 10, unit: 1 },
  { variable: 'MEDIA_MAX_LIVE_JOBS_PER_CALLER', read: env.getMediaMaxLiveJobsPerCaller, fallback: 3, min: 1, max: 20, unit: 1 },
  { variable: 'MEDIA_TTS_MAX_CHARS', read: env.getMediaTtsMaxChars, fallback: 1000, min: 50, max: 10_000, unit: 1 },
  { variable: 'MEDIA_JOB_POLL_INTERVAL_MS', read: env.getMediaJobPollIntervalMs, fallback: 2000, min: 500, max: 30_000, unit: 1 },
  { variable: 'MEDIA_VIDEO_TIMEOUT_MINUTES', read: env.getMediaVideoTimeoutMs, fallback: 15, min: 1, max: 120, unit: 60_000 },
  { variable: 'MEDIA_REQUEST_MAX_BYTES_MB', read: env.getMediaRequestMaxBytes, fallback: 8, min: 1, max: 32, unit: MIB },
  { variable: 'MEDIA_PROBE_THROTTLE_MS', read: env.getMediaProbeThrottleMs, fallback: 5000, min: 0, max: 60_000, unit: 1 },
];

const ALL_VARIABLES = [
  'MEDIA_ASSETS_DIR',
  'MEDIA_ALLOW_PRIVATE_UPSTREAM',
  'MEDIA_JOBS',
  ...NUMERIC_CASES.map((entry) => entry.variable),
];

afterEach(() => {
  for (const name of ALL_VARIABLES) delete process.env[name];
});

describe('media environment getters (AC-20)', () => {
  it('covers all 17 documented variables', () => {
    expect(ALL_VARIABLES).toHaveLength(17);
  });

  for (const entry of NUMERIC_CASES) {
    describe(entry.variable, () => {
      const set = (value: string): void => {
        process.env[entry.variable] = value;
      };

      it('defaults when unset', () => {
        expect(entry.read()).toBe(entry.fallback * entry.unit);
      });

      it('accepts an in-range value', () => {
        const value = Math.min(entry.max, entry.min + 1);
        set(String(value));
        expect(entry.read()).toBe(value * entry.unit);
      });

      it('clamps an out-of-range value to the nearest bound', () => {
        set(String(entry.max + 1000));
        expect(entry.read()).toBe(entry.max * entry.unit);
        set(String(entry.min - 1000));
        expect(entry.read()).toBe(entry.min * entry.unit);
      });

      it('falls back to the default for a non-numeric or blank value', () => {
        set('lots');
        expect(entry.read()).toBe(entry.fallback * entry.unit);
        set('   ');
        expect(entry.read()).toBe(entry.fallback * entry.unit);
      });
    });
  }

  it('reads the asset directory with a default', () => {
    expect(env.getMediaAssetsDir()).toBe('./data/media');
    process.env.MEDIA_ASSETS_DIR = ' /var/lib/aragon/media ';
    expect(env.getMediaAssetsDir()).toBe('/var/lib/aragon/media');
  });

  it('treats the private-upstream switch as off unless it is exactly "on"', () => {
    expect(env.isMediaPrivateUpstreamAllowed()).toBe(false);
    process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM = 'ON';
    expect(env.isMediaPrivateUpstreamAllowed()).toBe(true);
    process.env.MEDIA_ALLOW_PRIVATE_UPSTREAM = 'yes';
    expect(env.isMediaPrivateUpstreamAllowed()).toBe(false);
  });

  it('runs the job scheduler by default and only stops on "off"', () => {
    expect(env.getMediaJobsMode()).toBe('on');
    process.env.MEDIA_JOBS = 'off';
    expect(env.getMediaJobsMode()).toBe('off');
    process.env.MEDIA_JOBS = 'maybe';
    expect(env.getMediaJobsMode()).toBe('on');
  });
});
