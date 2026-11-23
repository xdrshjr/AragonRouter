import { beforeEach, describe, expect, it } from 'vitest';
import { GET as snapshotRoute } from '@/app/api/admin/agent/capability/route';
import { execute } from '@/lib/db';
import { insertRun } from '@/lib/agent/runs';
import { capabilitySnapshot } from '@/lib/agent/capability/admin';
import { intakeSummary } from '@/lib/agent/capability/intake/stats';
import { CAPABILITY_SOURCES } from '@/lib/agent/capability/types';
import {
  pruneCapabilityDaily,
  readCapabilityStats,
  upsertCapabilityDaily,
} from '@/lib/agent/capability/stats';
import { adminHeaders, jsonRequest, readJson } from '../../test-helpers';
import { OPS_HOST, setupOps } from './ops-fixtures';

const NOW = Date.parse('2026-11-22T12:00:00Z');
const DAY = 86_400_000;

let userId = '';

beforeEach(() => {
  ({ userId } = setupOps());
});

type Outcome = 'hit' | 'none' | 'timeout' | 'late' | 'unparsed' | 'failed';

function triage(outcome: Outcome, detail: Record<string, unknown> = {}, at = NOW - 1000): void {
  const status = { hit: 'ok', late: 'ok', none: 'empty', unparsed: 'empty', timeout: 'timeout', failed: 'failed' }[outcome];
  insertRun({
    userId, kind: 'reflection', status, createdAt: at,
    detail: { mode: 'intake', outcome, waitedMs: 100, ...detail },
  } as never);
}

describe('intake statistics (AC-CA2-18)', () => {
  it('counts the outcomes of the window and the refused sentences', () => {
    for (let i = 0; i < 3; i += 1) triage('hit');
    triage('hit', { noteRejected: true });
    triage('none');
    triage('none');
    triage('timeout');
    triage('late', { waitedMs: null, late: true });
    triage('unparsed');
    triage('failed');
    expect(intakeSummary(NOW - DAY)).toMatchObject({
      asked: 10, hit: 4, none: 2, timeout: 1, late: 1, unparsed: 1, noteRejected: 1,
    });
  });

  it('computes p50 and p95 over the requests that really waited, not background triages', () => {
    for (let ms = 100; ms <= 2000; ms += 100) triage('hit', { waitedMs: ms });
    triage('late', { waitedMs: null, late: true });
    triage('hit', { waitedMs: null });
    expect(intakeSummary(NOW - DAY)).toMatchObject({ asked: 22, p50WaitMs: 1000, p95WaitMs: 1900 });
  });

  it('has no percentile without a sample', () => {
    triage('late', { waitedMs: null });
    expect(intakeSummary(NOW - DAY)).toMatchObject({ asked: 1, p50WaitMs: null, p95WaitMs: null });
    expect(intakeSummary(NOW + DAY)).toMatchObject({ asked: 0, hit: 0, p50WaitMs: null });
  });

  it('ignores rows outside the window, reviews, preflight rows and queue-dropped rows', () => {
    triage('hit', {}, NOW - 9 * DAY);
    insertRun({ userId, kind: 'reflection', status: 'advice', createdAt: NOW - 1000, detail: { advice: 'x' } } as never);
    insertRun({
      userId, kind: 'reflection', status: 'ok', createdAt: NOW - 1000,
      detail: { mode: 'preflight', waitedMs: 500 },
    } as never);
    insertRun({ userId, kind: 'reflection', status: 'dropped', reason: 'stale', createdAt: NOW - 1000, detail: { mode: 'intake' } } as never);
    triage('none');
    expect(intakeSummary(NOW - DAY)).toMatchObject({ asked: 1, none: 1, p50WaitMs: 100 });
  });

  it('survives a row with damaged detail instead of failing the whole read', () => {
    triage('hit');
    insertRun({ userId, kind: 'reflection', status: 'ok', createdAt: NOW - 500, detail: {} } as never);
    execute("UPDATE agent_runs SET detail_json = 'not json' WHERE detail_json = '{}'");
    expect(intakeSummary(NOW - DAY)).toMatchObject({ asked: 1, hit: 1 });
  });
});

describe('the intake source in the aggregate (AC-CA2-18)', () => {
  it('is a member of CAPABILITY_SOURCES, or stats would silently drop it', () => {
    expect(CAPABILITY_SOURCES).toContain('intake');
  });

  it('accumulates hints and unmet for source intake and reports them by source', () => {
    upsertCapabilityDaily({ day: '2026-11-22', capability: 'ai_image', source: 'intake', hints: 2, unmet: 0 });
    upsertCapabilityDaily({ day: '2026-11-22', capability: 'ai_image', source: 'intake', hints: 3, unmet: 1 });
    const stats = readCapabilityStats('2026-11-01');
    expect(stats.bySource.intake).toBe(5);
    expect(stats.byCapability.find((entry) => entry.id === 'ai_image')).toMatchObject({ hints: 5, unmet: 1 });
    expect(pruneCapabilityDaily('2026-12-01')).toBe(1);
  });
});

describe('snapshot.intake (AC-CA2-18)', () => {
  it('carries the windowed figures and echoes the intake settings', () => {
    triage('hit', { waitedMs: 400 }, Date.now() - 1000);
    triage('timeout', { waitedMs: 2500 }, Date.now() - 1000);
    triage('hit', {}, Date.now() - 20 * DAY);
    const snapshot = capabilitySnapshot(new Request(`http://${OPS_HOST}/`, { headers: { host: OPS_HOST } }), 7);
    expect(snapshot.intake).toEqual({
      asked: 2, hit: 1, none: 0, timeout: 1, late: 0, unparsed: 0, noteRejected: 0,
      p50WaitMs: 400, p95WaitMs: 2500,
    });
    expect(snapshot.settings.intake).toEqual({
      enabled: true, waitMs: 2500, detachOnLexiconHit: true, followThrough: true,
    });
    expect(capabilitySnapshot(new Request('http://x/'), 30).intake.asked).toBe(3);
  });

  it('is served by the existing route and is all zero on an empty database', async () => {
    const request = jsonRequest(`http://${OPS_HOST}/api/admin/agent/capability`, {
      method: 'GET', headers: { ...adminHeaders(), host: OPS_HOST },
    });
    const { data } = await readJson<{ data: { intake: Record<string, unknown> } }>(await snapshotRoute(request));
    expect(data.intake).toEqual({
      asked: 0, hit: 0, none: 0, timeout: 0, late: 0, unparsed: 0, noteRejected: 0,
      p50WaitMs: null, p95WaitMs: null,
    });
  });
});
