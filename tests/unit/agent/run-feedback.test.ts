import { beforeEach, describe, expect, it } from 'vitest';
import { POST as postFeedback } from '@/app/api/me/agent/runs/[id]/feedback/route';
import { GET as listRuns } from '@/app/api/me/agent/runs/route';
import { GET as adminStats } from '@/app/api/admin/agent/stats/route';
import { execute, queryOne } from '@/lib/db';
import { adviceTallySince, setAdviceFeedback } from '@/lib/agent/run-feedback';
import { insertRun } from '@/lib/agent/runs';
import { setDisabledByAdmin, resetPrefsCacheForTests } from '@/lib/agent/prefs';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../test-helpers';

const BASE = 'http://localhost/api/me/agent/runs';

interface Setup {
  owner: string;
  stranger: string;
  adviceId: string;
  injectId: string;
}

function seed(): Setup {
  prepareTestEnv();
  resetPrefsCacheForTests();
  const owner = createMemberUser('fb-owner').id;
  const stranger = createMemberUser('fb-stranger').id;
  const adviceId = insertRun({
    userId: owner,
    kind: 'reflection',
    status: 'advice',
    detail: { advice: 'check the failing test', mode: 'after' },
  });
  const injectId = insertRun({ userId: owner, kind: 'inject', status: 'ok' });
  return { owner, stranger, adviceId, injectId };
}

async function rate(userId: string, id: string, verdict: unknown): Promise<Response> {
  return postFeedback(
    jsonRequest(`${BASE}/${id}/feedback`, {
      headers: memberHeaders({ id: userId }),
      body: { verdict },
    }),
    routeContext({ id }),
  );
}

let state: Setup;

beforeEach(() => {
  state = seed();
});

describe('advice feedback SQL (AC-77, RV2-4)', () => {
  it('runs the real statement on node:sqlite: set, change and withdraw', () => {
    const { owner, adviceId } = state;
    expect(setAdviceFeedback(owner, adviceId, 'helpful').detail.feedback).toBe('helpful');
    expect(setAdviceFeedback(owner, adviceId, 'noise').detail.feedback).toBe('noise');
    const kept = setAdviceFeedback(owner, adviceId, null);
    expect(kept.detail.feedback).toBeUndefined();
    expect(kept.detail.advice).toBe('check the failing test');
  });

  it('does not use a reused numbered placeholder', () => {
    expect(() => execute('SELECT ?1, ?1', ['x'])).toThrow();
  });

  it('answers a damaged detail row with not-found instead of an error', () => {
    execute('UPDATE agent_runs SET detail_json = ? WHERE id = ?', ['{not json', state.adviceId]);
    expect(() => setAdviceFeedback(state.owner, state.adviceId, 'helpful')).toThrow(/not found/);
  });
});

describe('POST /api/me/agent/runs/[id]/feedback (AC-77)', () => {
  it('rates the own advice row and the list carries it', async () => {
    const res = await rate(state.owner, state.adviceId, 'helpful');
    expect(res.status).toBe(200);
    const body = await readJson<{ data: { run: { id: string; feedback: string | null } } }>(res);
    expect(body.data.run).toMatchObject({ id: state.adviceId, feedback: 'helpful' });
    const list = await listRuns(
      jsonRequest(BASE, { method: 'GET', headers: memberHeaders({ id: state.owner }) }),
    );
    const rows = (await readJson<{ data: { id: string; feedback: string | null }[] }>(list)).data;
    expect(rows.find((row) => row.id === state.adviceId)?.feedback).toBe('helpful');
    expect(rows.find((row) => row.id === state.injectId)?.feedback).toBeNull();
  });

  it('gives the same 404 for somebody else, a non-advice row and an unknown id', async () => {
    const texts: string[] = [];
    for (const [user, id] of [
      [state.stranger, state.adviceId],
      [state.owner, state.injectId],
      [state.owner, 'no-such-run'],
    ] as const) {
      const res = await rate(user, id, 'noise');
      expect(res.status).toBe(404);
      texts.push(await res.text());
    }
    expect(new Set(texts).size).toBe(1);
    expect(JSON.parse(texts[0] as string).error.code).toBe('AGENT_NOT_FOUND');
    const stored = queryOne<{ detail_json: string }>(
      'SELECT detail_json FROM agent_runs WHERE id = ?',
      [state.adviceId],
    );
    expect(stored?.detail_json).not.toContain('feedback');
  });

  it('rejects a verdict outside the three values and a visitor', async () => {
    expect((await rate(state.owner, state.adviceId, 'great')).status).toBe(400);
    expect((await rate(state.owner, state.adviceId, undefined)).status).toBe(400);
    const anonymous = await postFeedback(
      jsonRequest(`${BASE}/${state.adviceId}/feedback`, { body: { verdict: 'helpful' } }),
      routeContext({ id: state.adviceId }),
    );
    expect(anonymous.status).toBe(401);
  });

  it('still works for a user an administrator paused (RV2-18)', async () => {
    setDisabledByAdmin(state.owner, true, 'test');
    expect((await rate(state.owner, state.adviceId, 'noise')).status).toBe(200);
  });
});

describe('advice tally', () => {
  it('counts per rating and exposes it to the administrator (AC-77)', async () => {
    const second = insertRun({ userId: state.owner, kind: 'reflection', status: 'advice' });
    insertRun({ userId: state.stranger, kind: 'reflection', status: 'advice' });
    setAdviceFeedback(state.owner, state.adviceId, 'helpful');
    setAdviceFeedback(state.owner, second, 'noise');
    expect(adviceTallySince(0)).toEqual({ helpful: 1, noise: 1, unrated: 1 });
    expect(adviceTallySince(0, state.owner)).toEqual({ helpful: 1, noise: 1, unrated: 0 });
    const res = await adminStats(
      jsonRequest('http://localhost/api/admin/agent/stats', { method: 'GET', headers: adminHeaders() }),
    );
    const body = await readJson<{ data: { advice: { helpful: number; noise: number; unrated: number } } }>(res);
    expect(body.data.advice).toEqual({ helpful: 1, noise: 1, unrated: 1 });
  });
});
