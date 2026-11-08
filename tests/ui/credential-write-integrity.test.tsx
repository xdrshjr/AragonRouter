import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CredentialTable } from '@/components/console/providers/CredentialTable';
import {
  NOTHING_DELETED_TITLE,
  NOT_SAVED_BADGE,
  NOT_SAVED_HINT,
  describeDeletedWithUndo,
  describeFailedBreakdown,
  describeMissing,
  describeNothingDeleted,
  describeRestoreFailure,
  describeRestored,
} from '@/components/console/credential-copy';
import { shouldRereadOnReturn } from '@/components/console/credential-view';
import { restoreCredentials } from '@/components/console/api';
import type { CredentialPublic } from '@/components/console/types';

/**
 * "A write that failed must leave a trace, and a false success must not be reported"
 * (AC-11 / AC-12 / AC-13), console side.
 *
 * The row badge is what survives the four-second toast; the reread rule is what makes an
 * F5 (or a bfcache restore) show the server's truth instead of a stale DOM.
 */

const NOW = Date.parse('2025-06-01T00:00:00.000Z');
const NOOP = (): void => undefined;

function cred(overrides: Partial<CredentialPublic> = {}): CredentialPublic {
  return {
    id: 'c1',
    providerId: 'p1',
    label: 'Alpha',
    maskedKey: 'sk-a…z9',
    enabled: true,
    health: 'ok',
    availability: 'available',
    cooldownUntil: null,
    consecutiveFailures: 0,
    lastStatus: null,
    lastError: null,
    lastCheckedAt: null,
    lastCheckLatencyMs: null,
    lastUsedAt: null,
    lastSuccessAt: null,
    lastFailureAt: null,
    successCount: 0,
    failureCount: 0,
    position: 0,
    note: null,
    expiresAt: null,
    expiry: 'none',
    rpmLimit: null,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function table(writeErrors: ReadonlyMap<string, string>): string {
  return renderToStaticMarkup(
    <CredentialTable
      items={[cred()]}
      selected={new Set()}
      activeStates={new Map()}
      latestResults={new Map()}
      pendingIds={new Set()}
      writeErrors={writeErrors}
      now={NOW}
      showMakePrimary={false}
      refreshing={false}
      header={{ checked: false, indeterminate: false }}
      onToggleAll={NOOP}
      onToggleSelected={NOOP}
      onToggleEnabled={NOOP}
      onTest={NOOP}
      onEdit={NOOP}
      onMakePrimary={NOOP}
      onDelete={NOOP}
    />,
  );
}

describe('the trace a refused write leaves (AC-12)', () => {
  it('says nothing on a row whose writes went through', () => {
    expect(table(new Map())).not.toContain(NOT_SAVED_BADGE);
  });

  it('marks the row, and points the switch at the reason', () => {
    const html = table(new Map([['c1', 'the gateway refused the change']]));
    expect(html).toContain(NOT_SAVED_BADGE);
    // Screen readers get the sentence through aria-describedby, not only through a title.
    expect(html).toContain('aria-describedby="not-saved-c1"');
    expect(html).toContain('id="not-saved-c1"');
    expect(html).toContain(NOT_SAVED_HINT);
    expect(html).toContain('the gateway refused the change');
  });
});

describe('whether coming back means reading again (AC-13)', () => {
  it('always re-reads a bfcache restoration: the DOM is a snapshot', () => {
    expect(
      shouldRereadOnReturn({ lastReadAt: 200, lastWriteAt: 100, persisted: true }),
    ).toBe(true);
    expect(
      shouldRereadOnReturn({ lastReadAt: 0, lastWriteAt: 0, persisted: true }),
    ).toBe(true);
  });

  it('re-reads a plain tab return only after a write', () => {
    expect(
      shouldRereadOnReturn({ lastReadAt: 100, lastWriteAt: 200, persisted: false }),
    ).toBe(true);
  });

  it('sends nothing when nothing was written since the last read', () => {
    expect(
      shouldRereadOnReturn({ lastReadAt: 200, lastWriteAt: 200, persisted: false }),
    ).toBe(false);
    expect(shouldRereadOnReturn({ lastReadAt: 0, lastWriteAt: 0, persisted: false })).toBe(false);
  });
});

describe('a delete no longer reports a false success (AC-11)', () => {
  it('says "nothing was deleted" instead of "0 keys deleted"', () => {
    expect(NOTHING_DELETED_TITLE).toBe('Nothing was deleted');
    expect(describeNothingDeleted()).toContain('Nothing was deleted');
    expect(describeNothingDeleted()).not.toContain('0 keys deleted');
  });

  it('spells out the keys that were already gone', () => {
    expect(describeMissing(2)).toBe('2 keys had already gone.');
    expect(describeMissing(1)).toBe('1 key had already gone.');
  });

  it('names the undo window in the success line', () => {
    expect(describeDeletedWithUndo(3)).toBe('3 keys deleted · Undo within 8 s');
    expect(describeRestored(2)).toBe('2 keys restored');
  });
});

describe('the copy of the failed-key cleanup', () => {
  it('counts each kind of failure, and says so when there is none', () => {
    expect(describeFailedBreakdown({ invalid: 42, exhausted: 8, error: 3 })).toBe(
      '42 dead · 8 out of credit · 3 with errors',
    );
    expect(describeFailedBreakdown({ invalid: 1, exhausted: 0, error: 0 })).toBe('1 dead');
    expect(describeFailedBreakdown({ invalid: 0, exhausted: 0, error: 0 })).toBe('no failed keys');
  });

  it('explains every reason a restore can refuse', () => {
    expect(describeRestoreFailure('expired')).toContain('24 h');
    expect(describeRestoreFailure('already_present')).toContain('already back');
    expect(describeRestoreFailure('pool_full')).toContain('pool is full');
    expect(describeRestoreFailure('corrupt')).toContain('unreadable');
    expect(describeRestoreFailure('not_found')).toContain('no longer in the trash');
  });
});

describe('the restore request', () => {
  const calls: Array<{ url: string; body: unknown }> = [];

  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        return new Response(
          JSON.stringify({
            data: { restored: 2, failed: [{ id: 'c3', reason: 'pool_full' }] },
          }),
          { status: 200 },
        );
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('addresses a delete by its batch, and reads the per-row report', async () => {
    const report = await restoreCredentials('p1', { batchId: 'b-1' });
    expect(calls[0]?.url).toBe('/api/admin/providers/p1/credentials/restore');
    expect(calls[0]?.body).toEqual({ batchId: 'b-1' });
    expect(report).toEqual({ restored: 2, failed: [{ id: 'c3', reason: 'pool_full' }] });
  });

  it('falls back to explicit ids when the delete was split over several requests', async () => {
    await restoreCredentials('p1', { ids: ['a', 'b'] });
    expect(calls[0]?.body).toEqual({ ids: ['a', 'b'] });
  });
});
