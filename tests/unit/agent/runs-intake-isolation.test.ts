import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import {
  BookkeepingBuffer,
  bookkeeping,
  resetBookkeepingForTests,
} from '@/lib/agent/bookkeeping';
import { recordIntake, type IntakeVerdict } from '@/lib/agent/capability/intake/run';
import {
  adviceTallySince,
  setAdviceFeedback,
} from '@/lib/agent/run-feedback';
import {
  countRunsSince,
  dailyRunSeries,
  insertRun,
  listRuns,
  preflightWaits,
} from '@/lib/agent/runs';
import { toAdminRunDto, toRunDto } from '@/lib/agent/view';
import { AgentError } from '@/lib/agent/errors';
import type { AgentRunStatus } from '@/lib/agent/types';
import { createMemberUser, prepareTestEnv } from '../test-helpers';

const NOW = Date.parse('2026-11-22T12:00:00Z');
const SINCE = NOW - 86_400_000;

let userId = '';

beforeEach(() => {
  prepareTestEnv();
  resetBookkeepingForTests(new BookkeepingBuffer({ flushMs: 5 }));
  userId = createMemberUser('isolated').id;
});

function review(status: AgentRunStatus, detail: Record<string, unknown> = {}): string {
  return insertRun({ userId, kind: 'reflection', status, createdAt: NOW - 1000, detail });
}

function triage(status: AgentRunStatus, outcome: string): string {
  return insertRun({
    userId, kind: 'reflection', status, createdAt: NOW - 1000, reason: status === 'timeout' ? 'timeout' : null,
    detail: { mode: 'intake', outcome, waitedMs: 300 },
  });
}

/** N reviews (ok / advice / empty) and M triage rows of every status a triage may have. */
function seed(): { reviews: number; advice: number; intake: number } {
  review('ok');
  review('ok');
  review('empty');
  review('advice', { advice: 'look at the error' });
  review('advice', { advice: 'read the log' });
  triage('ok', 'hit');
  triage('ok', 'late');
  triage('empty', 'none');
  triage('empty', 'unparsed');
  return { reviews: 5, advice: 2, intake: 4 };
}

describe('the five read points of agent_runs (AC-CA2-17)', () => {
  it('1. countRunsSince: reviews and advice do not count triage rows, for everyone and per user', () => {
    const { reviews, advice } = seed();
    expect(countRunsSince(SINCE)).toMatchObject({ reviews, advice });
    expect(countRunsSince(SINCE, userId)).toMatchObject({ reviews, advice });
  });

  it('2. dailyRunSeries: the same two columns leave triage rows out', () => {
    const { reviews, advice } = seed();
    const series = dailyRunSeries(SINCE);
    expect(series).toHaveLength(1);
    expect(series[0]).toMatchObject({ day: '2026-11-22', reviews, advice });
  });

  it('3. failures keep counting triage timeouts and failures (documented on purpose)', () => {
    seed();
    review('timeout');
    triage('timeout', 'timeout');
    triage('failed', 'failed');
    expect(countRunsSince(SINCE).failures).toBe(3);
    expect(dailyRunSeries(SINCE)[0]?.failures).toBe(3);
    expect(countRunsSince(SINCE).reviews).toBe(5);
  });

  it('4a. DELIVERED_SQL cannot touch a triage row (it only updates status advice)', () => {
    const adviceId = review('advice', { advice: 'x', delivered: false });
    const intakeId = triage('ok', 'hit');
    bookkeeping().push({ kind: 'delivered', userId, runId: adviceId });
    bookkeeping().push({ kind: 'delivered', userId, runId: intakeId });
    bookkeeping().flush();
    const detailOf = (id: string) =>
      JSON.parse(queryAll<{ detail_json: string }>('SELECT detail_json FROM agent_runs WHERE id = ?', [id])[0]?.detail_json ?? '{}');
    expect(detailOf(adviceId).delivered).toBe(true);
    expect(detailOf(intakeId)).toEqual({ mode: 'intake', outcome: 'hit', waitedMs: 300 });
  });

  it('4b. advice feedback and its tally ignore triage rows, and rating one is a not-found', () => {
    const adviceId = review('advice', { advice: 'x' });
    const intakeId = triage('ok', 'hit');
    expect(setAdviceFeedback(userId, adviceId, 'helpful').detail.feedback).toBe('helpful');
    expect(() => setAdviceFeedback(userId, intakeId, 'noise')).toThrow(AgentError);
    expect(adviceTallySince(SINCE, userId)).toEqual({ helpful: 1, noise: 0, unrated: 0 });
    const stored = queryAll<{ detail_json: string }>('SELECT detail_json FROM agent_runs WHERE id = ?', [intakeId]);
    expect(stored[0]?.detail_json).not.toContain('feedback');
  });

  it('5. the member row view carries detail.mode and outcome so the console can label it', () => {
    const id = triage('ok', 'hit');
    const row = listRuns({ userId }).rows.find((entry) => entry.id === id);
    if (!row) throw new Error('row missing');
    const dto = toRunDto(row, new Map());
    expect(dto.detail).toMatchObject({ mode: 'intake', outcome: 'hit' });
    expect(dto.delivery).toBeNull();
    expect(dto.feedback).toBeNull();
    // The administrator view keeps numbers and booleans only, exactly as for preflight rows.
    expect(toAdminRunDto(row).detail).toEqual({ waitedMs: 300 });
  });

  it('leaves the preflight waits untouched by triage rows', () => {
    insertRun({ userId, kind: 'reflection', status: 'ok', createdAt: NOW - 500, detail: { mode: 'preflight', waitedMs: 700 } });
    triage('ok', 'hit');
    expect(preflightWaits(SINCE)).toEqual([{ waitedMs: 700, timedOut: false }]);
  });

  it('keeps a row with damaged detail counted as a review instead of failing the aggregate', () => {
    review('ok');
    triage('ok', 'hit');
    review('empty');
    execute("UPDATE agent_runs SET detail_json = 'not json' WHERE status = 'empty'");
    expect(countRunsSince(SINCE).reviews).toBe(2);
    expect(dailyRunSeries(SINCE)[0]?.reviews).toBe(2);
  });
});

describe('recordIntake never writes status advice (CA2-INV-12)', () => {
  const verdict = (kind: IntakeVerdict['kind']): IntakeVerdict => ({
    kind, needs: kind === 'need' ? ['ai_image'] : [], note: kind === 'need' ? 'Make a hero image.' : null,
    noteRejected: false, invalid: 0, latencyMs: 20, inputTokens: 10, outputTokens: 3,
  });
  const subject = {
    userId: '', keyId: 'k', modelKey: 'm', conversationKey: 'c', fastLabel: 'fast', turn: 1,
  };

  it('uses only ok / empty / failed / timeout / dropped across every verdict and delivery', () => {
    const subjectOf = { ...subject, userId };
    for (const kind of ['need', 'none', 'unparsed', 'failed', 'timeout'] as const) {
      for (const delivery of [{ late: false, injected: true, waitedMs: 100 }, { late: true, waitedMs: null }]) {
        recordIntake(subjectOf, verdict(kind), delivery);
      }
    }
    recordIntake(subjectOf, verdict('need'), { late: false, waitedMs: null, dropped: 'stale' });
    bookkeeping().flush();
    const rows = queryAll<{ status: string; detail_json: string }>('SELECT status, detail_json FROM agent_runs');
    expect(rows.length).toBe(11);
    expect(new Set(rows.map((row) => row.status))).toEqual(new Set(['ok', 'empty', 'failed', 'timeout', 'dropped']));
    expect(rows.every((row) => JSON.parse(row.detail_json).mode === 'intake')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('Make a hero image');
    expect(countRunsSince(SINCE, userId).reviews).toBe(0);
    expect(countRunsSince(SINCE, userId).advice).toBe(0);
  });
});
