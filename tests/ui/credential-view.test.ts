import { describe, expect, it } from 'vitest';
import {
  EMPTY_CREDENTIAL_SUMMARY,
  describeCooldownNote,
  describeCredentialStatus,
  describeLastCheck,
  describeLogCredential,
  describePoolAvailability,
  describePoolSegments,
  describeTraffic,
  formatCooldownRemaining,
  describeProbeCoverage,
  isInconclusiveCheck,
  isProblemCredential,
  keysPageHref,
  needsFirstKey,
  poolSegments,
  readPoolSummary,
  withEnabled,
} from '@/components/console/credential-view';
import type { CredentialPublic, CredentialSummary } from '@/components/console/types';

const NOW = Date.parse('2025-06-01T12:00:00.000Z');

function credential(overrides: Partial<CredentialPublic> = {}): CredentialPublic {
  return {
    id: 'cred-1',
    providerId: 'prov-1',
    label: 'Key 001',
    maskedKey: 'sk-a…9fQz',
    enabled: true,
    health: 'ok',
    availability: 'available',
    cooldownUntil: null,
    consecutiveFailures: 0,
    lastStatus: 200,
    lastError: null,
    lastCheckedAt: '2025-06-01T11:56:00.000Z',
    lastCheckLatencyMs: 182,
    lastUsedAt: '2025-06-01T11:58:00.000Z',
    lastSuccessAt: '2025-06-01T11:58:00.000Z',
    lastFailureAt: null,
    successCount: 120,
    failureCount: 3,
    position: 0,
    note: null,
    expiresAt: null,
    expiry: 'none',
    rpmLimit: null,
    createdAt: '2025-05-01T00:00:00.000Z',
    updatedAt: '2025-06-01T11:58:00.000Z',
    ...overrides,
  };
}

function inMs(ms: number): string {
  return new Date(NOW + ms).toISOString();
}

describe('formatCooldownRemaining', () => {
  it.each([
    [45_000, '45s'],
    [60_000, '1m'],
    [90_000, '2m'],
    [5 * 60_000, '5m'],
    [3_600_000, '1h'],
    [3_900_000, '1h 5m'],
  ])('%i ms -> %s', (ms, expected) => {
    expect(formatCooldownRemaining(inMs(ms), NOW)).toBe(expected);
  });

  it('is null for no cooldown, a passed one and garbage', () => {
    expect(formatCooldownRemaining(null, NOW)).toBeNull();
    expect(formatCooldownRemaining(inMs(-1000), NOW)).toBeNull();
    expect(formatCooldownRemaining('not a date', NOW)).toBeNull();
  });
});

describe('describeCredentialStatus', () => {
  it('maps every health to a word, a tone and a glyph (never colour alone)', () => {
    const rows = [
      [{ health: 'ok' as const }, 'Healthy', 'success', 'check'],
      [{ health: 'unknown' as const }, 'Untested', 'neutral', 'dash'],
      [{ health: 'error' as const }, 'Error', 'warning', 'alert'],
      [{ health: 'exhausted' as const }, 'Quota exhausted', 'danger', 'ban'],
    ] as const;
    for (const [override, label, tone, glyph] of rows) {
      expect(describeCredentialStatus(credential(override), NOW)).toMatchObject({
        label,
        tone,
        glyph,
      });
    }
  });

  it('shows the HTTP status for an invalid key and when a rate limit resumes', () => {
    expect(describeCredentialStatus(credential({ health: 'invalid', lastStatus: 401 }), NOW).label).toBe(
      'Invalid (401)',
    );
    expect(describeCredentialStatus(credential({ health: 'invalid', lastStatus: 500 }), NOW).label).toBe(
      'Invalid',
    );
    const limited = credential({
      health: 'rate_limited',
      availability: 'cooling',
      cooldownUntil: inMs(120_000),
    });
    expect(describeCredentialStatus(limited, NOW).label).toBe('Rate limited · resumes in 2m');
    expect(describeCredentialStatus({ ...limited, cooldownUntil: null }, NOW).label).toBe('Rate limited');
  });

  it('reads Disabled for a switched-off key whatever it last did', () => {
    const view = describeCredentialStatus(credential({ enabled: false, health: 'invalid' }), NOW);
    expect(view).toMatchObject({ label: 'Disabled', tone: 'neutral', glyph: 'pause' });
  });

  it('carries the redacted last error as the tooltip detail', () => {
    const view = describeCredentialStatus(credential({ health: 'error', lastError: 'upstream responded 502' }), NOW);
    expect(view.detail).toBe('upstream responded 502');
  });

  it('notes a cooldown for keys whose label has no countdown', () => {
    const invalid = credential({ health: 'invalid', cooldownUntil: inMs(300_000) });
    expect(describeCooldownNote(invalid, NOW)).toBe('tried last for 5m');
    expect(describeCooldownNote(credential({ health: 'rate_limited', cooldownUntil: inMs(300_000) }), NOW)).toBeNull();
    expect(describeCooldownNote(credential({ enabled: false, cooldownUntil: inMs(300_000) }), NOW)).toBeNull();
  });
});

describe('isInconclusiveCheck', () => {
  it('trusts the newest local answer over the stored status', () => {
    expect(isInconclusiveCheck(credential(), { inconclusive: true })).toBe(true);
    expect(isInconclusiveCheck(credential({ lastStatus: 404 }), { inconclusive: false })).toBe(false);
  });

  it('recognises the trace of an unverifiable check after a reload', () => {
    for (const lastStatus of [404, 405, 501]) {
      expect(isInconclusiveCheck(credential({ health: 'unknown', lastStatus }))).toBe(true);
    }
    expect(isInconclusiveCheck(credential({ lastStatus: 200 }))).toBe(false);
    expect(isInconclusiveCheck(credential({ lastStatus: null }))).toBe(false);
    expect(isInconclusiveCheck(credential({ health: 'invalid', lastStatus: 404 }))).toBe(false);
  });
});

describe('describeProbeCoverage', () => {
  const leg = (name: 'models' | 'inference', attempted = true) => ({
    name,
    attempted,
    ok: true,
    inconclusive: false,
    status: 200,
    latencyMs: 10,
    model: name === 'inference' ? 'claude-3-5-haiku-latest' : null,
    message: 'ok',
  });

  it('reads a real call that decided the verdict as verified', () => {
    expect(describeProbeCoverage({ decidedBy: 'inference', legs: [leg('models'), leg('inference')] })).toBe(
      'verified',
    );
  });

  it('reads a connectivity-only answer as connectivity, whatever decided it', () => {
    const skipped = [leg('models'), leg('inference', false)];
    expect(describeProbeCoverage({ decidedBy: 'models', legs: skipped })).toBe('connectivity');
    // An older server sends no legs at all: it never made the call either.
    expect(describeProbeCoverage({ decidedBy: 'models', legs: [] })).toBe('connectivity');
  });

  it('says nothing when there is no answer to read', () => {
    expect(describeProbeCoverage(null)).toBe('unknown');
    expect(describeProbeCoverage(undefined)).toBe('unknown');
  });
});

describe('row text', () => {
  it('describes the last check and the traffic', () => {
    expect(describeLastCheck(credential(), NOW)).toBe('4 min ago · 182 ms');
    expect(describeLastCheck(credential({ lastCheckedAt: null }), NOW)).toBe('Never tested');
    expect(describeLastCheck(credential({ lastCheckLatencyMs: null }), NOW)).toBe('4 min ago');
    expect(describeTraffic(credential(), NOW)).toEqual({
      counts: '120 ok / 3 failed',
      lastUsed: 'last used 2 min ago',
    });
    expect(describeTraffic(credential({ lastUsedAt: null }), NOW).lastUsed).toBe('never used');
  });

  it('classifies problems', () => {
    for (const health of ['invalid', 'exhausted', 'rate_limited', 'error'] as const) {
      expect(isProblemCredential(credential({ health }))).toBe(true);
    }
    expect(isProblemCredential(credential({ health: 'ok' }))).toBe(false);
    expect(isProblemCredential(credential({ health: 'unknown' }))).toBe(false);
  });

  it('applies an optimistic enable the way the server derives availability', () => {
    const cooling = credential({ enabled: false, availability: 'disabled', cooldownUntil: inMs(60_000) });
    expect(withEnabled(cooling, true, NOW)).toMatchObject({ enabled: true, availability: 'cooling' });
    expect(withEnabled(credential(), false, NOW)).toMatchObject({ enabled: false, availability: 'disabled' });
    expect(withEnabled(credential({ enabled: false, availability: 'disabled' }), true, NOW).availability).toBe(
      'available',
    );
  });
});

describe('pool summary text', () => {
  const summary: CredentialSummary = {
    total: 12,
    enabled: 10,
    available: 9,
    cooling: 2,
    attention: 1,
    disabled: 2,
  };

  it('reads "9 / 12 available" and "No keys"', () => {
    expect(describePoolAvailability(summary)).toBe('9 / 12 available');
    expect(describePoolAvailability(EMPTY_CREDENTIAL_SUMMARY)).toBe('No keys');
  });

  it('gives the bar four slices and a sentence for assistive technology', () => {
    expect(poolSegments(summary).map((slice) => [slice.key, slice.count])).toEqual([
      ['available', 9],
      ['cooling', 2],
      ['attention', 1],
      ['disabled', 2],
    ]);
    expect(describePoolSegments(summary)).toBe('9 available, 2 cooling down, 1 need attention, 2 disabled');
    expect(describePoolSegments(EMPTY_CREDENTIAL_SUMMARY)).toBe('no keys');
  });

  it('reads a provider from an older server as an empty pool', () => {
    expect(readPoolSummary({})).toBe(EMPTY_CREDENTIAL_SUMMARY);
    expect(readPoolSummary({ credentials: summary })).toBe(summary);
  });
});

describe('log credential', () => {
  it('shows a label, a dash, or "Deleted key" with a short id', () => {
    expect(describeLogCredential({ credentialId: 'abc', credentialLabel: 'Key 002' })).toEqual({
      kind: 'named',
      label: 'Key 002',
      shortId: null,
    });
    expect(describeLogCredential({ credentialId: null, credentialLabel: null })).toMatchObject({
      kind: 'none',
      label: '—',
    });
    expect(describeLogCredential({})).toMatchObject({ kind: 'none' });
    expect(
      describeLogCredential({ credentialId: '0123456789abcdef', credentialLabel: null }),
    ).toEqual({ kind: 'deleted', label: 'Deleted key', shortId: '01234567' });
  });
});

describe('keys page helpers', () => {
  it('links to the provider page and asks for a first key only when none was given', () => {
    expect(keysPageHref('a b/c')).toBe('/console/providers/a%20b%2Fc');
    expect(needsFirstKey({})).toBe(true);
    expect(needsFirstKey({ apiKey: '   ' })).toBe(true);
    expect(needsFirstKey({ apiKey: 'sk-live-123456' })).toBe(false);
  });
});
