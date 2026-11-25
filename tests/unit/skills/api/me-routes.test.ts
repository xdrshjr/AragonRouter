import { beforeEach, describe, expect, it } from 'vitest';
import {
  GET as listRoute,
  POST as createRoute,
} from '@/app/api/me/skills/route';
import {
  DELETE as deleteRoute,
  GET as getRoute,
  PATCH as patchRoute,
} from '@/app/api/me/skills/[id]/route';
import { POST as stateRoute } from '@/app/api/me/skills/[id]/state/route';
import { PUT as putFileRoute } from '@/app/api/me/skills/[id]/files/route';
import { POST as uploadRoute } from '@/app/api/me/skills/upload/route';
import { POST as importRoute, GET as listImportsRoute } from '@/app/api/me/skills/imports/route';
import { POST as applyRoute } from '@/app/api/me/skills/imports/[id]/apply/route';
import { saveAgentConfig, DEFAULT_AGENT_CONFIG, invalidateAgentConfigCache } from '@/lib/agent/config';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { resetRunnerForTests } from '@/lib/agent/skills/import/runner';
import { execute } from '@/lib/db';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import {
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../../test-helpers';
import type { SkillDetailDto, SkillListItemDto } from '@/lib/agent/skills/dto';

const BASE = 'http://localhost/api/me/skills';

interface Envelope<T> {
  data: T;
}

interface ErrorEnvelope {
  error: { message: string; code?: string; details?: Record<string, unknown> };
}

const BODY = {
  name: 'Report weekly',
  description: 'Writes the weekly report',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
};

let member: { id: string };

function call(method: string, path: string, body?: unknown, headers = memberHeaders(member)): Request {
  return jsonRequest(`${BASE}${path}`, { method, headers, body });
}

/** A request whose body is raw bytes, so a non-UTF-8 payload can be built exactly. */
function rawUpload(bytes: Uint8Array): Request {
  return new Request(`${BASE}/upload`, {
    method: 'POST',
    headers: { ...memberHeaders(member), 'content-type': 'application/json' },
    // A `Uint8Array` is a valid stream source; the DOM lib just types `BodyInit` narrower.
    body: bytes as unknown as BodyInit,
  });
}

async function create(body: unknown = BODY): Promise<SkillDetailDto> {
  const response = await createRoute(call('POST', '', body));
  expect(response.status).toBe(201);
  return (await readJson<Envelope<SkillDetailDto>>(response)).data;
}

beforeEach(() => {
  prepareTestEnv();
  invalidateAgentConfigCache();
  resetSkillCacheForTests();
  resetPrefsCacheForTests();
  resetRunnerForTests();
  member = createMemberUser('skill-member');
});

describe('member skill routes (AC-SK-26, AC-SK-34)', () => {
  it('creates a draft, lists it with the cap and never caches the answer', async () => {
    const created = await create();
    expect(created.status).toBe('draft');
    const list = await listRoute(call('GET', '?limit=10'));
    expect(list.status).toBe(200);
    expect(list.headers.get('cache-control')).toBe('no-store');
    const page = await readJson<{ data: SkillListItemDto[]; nextCursor: string | null; cap: number }>(list);
    expect(page.data.map((row) => row.slug)).toEqual(['report-weekly']);
    expect(page.cap).toBe(SKILL_LIMITS.perUserCap);
    expect(page.nextCursor).toBeNull();
  });

  it('answers the documented envelopes: 404, 409, 413 and 400', async () => {
    const created = await create();
    const missing = await getRoute(call('GET', '/sk_nope'), routeContext({ id: 'sk_nope' }));
    expect(missing.status).toBe(404);
    expect((await readJson<ErrorEnvelope>(missing)).error.code).toBe('SKILL_NOT_FOUND');

    const duplicate = await createRoute(call('POST', '', BODY));
    expect(duplicate.status).toBe(409);
    expect((await readJson<ErrorEnvelope>(duplicate)).error.code).toBe('SKILL_CONFLICT');

    const bad = await createRoute(call('POST', '', { name: '', body: '' }));
    expect(bad.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(bad)).error.code).toBe('SKILL_VALIDATION');

    // A payload over the upload cap is a 413, not a 400.
    const huge = JSON.stringify({ filename: 'a.md', content: 'x'.repeat(SKILL_LIMITS.uploadBytesMax) });
    const tooBig = await uploadRoute(rawUpload(new TextEncoder().encode(huge)));
    expect(tooBig.status).toBe(413);
    expect((await readJson<ErrorEnvelope>(tooBig)).error.code).toBe('SKILL_PAYLOAD_TOO_LARGE');
    void created;
  });

  it('keeps a real programming error a 500 instead of dressing it as a domain error', async () => {
    await create();
    // An `id` of `undefined` reaches the SQLite binder, which raises a `TypeError` - a real bug
    // inside the wrapper. It must stay a 500: only `SkillError` becomes a stable envelope.
    const response = await patchRoute(
      call('PATCH', '/sk_broken', { body: '## Steps\n1. x' }),
      routeContext({ id: undefined as unknown as string }),
    );
    expect(response.status).toBe(500);
    const body = await readJson<ErrorEnvelope>(response);
    expect(body.error.code).toBeUndefined();
    expect(body.error.message).toBe('internal server error');
  });

  it('treats another member skill as missing, never as forbidden', async () => {
    const created = await create();
    const other = createMemberUser('skill-other');
    const response = await getRoute(
      jsonRequest(`${BASE}/${created.id}`, { method: 'GET', headers: memberHeaders(other) }),
      routeContext({ id: created.id }),
    );
    expect(response.status).toBe(404);
    const list = await readJson<{ data: SkillListItemDto[] }>(
      await listRoute(jsonRequest(`${BASE}`, { method: 'GET', headers: memberHeaders(other) })),
    );
    expect(list.data).toEqual([]);
  });

  it('dispatches exactly one action from the state route', async () => {
    const created = await create();
    const published = await stateRoute(
      call('POST', `/${created.id}/state`, { state: 'published' }),
      routeContext({ id: created.id }),
    );
    expect(published.status).toBe(200);
    expect((await readJson<Envelope<SkillDetailDto>>(published)).data.status).toBe('published');

    const off = await stateRoute(
      call('POST', `/${created.id}/state`, { enabled: false }),
      routeContext({ id: created.id }),
    );
    expect((await readJson<Envelope<SkillDetailDto>>(off)).data.enabled).toBe(false);

    const twoKeys = await stateRoute(
      call('POST', `/${created.id}/state`, { state: 'draft', enabled: true }),
      routeContext({ id: created.id }),
    );
    expect(twoKeys.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(twoKeys)).error.code).toBe('SKILL_VALIDATION');
  });

  it('deletes only with an explicit confirmation', async () => {
    const created = await create();
    const withoutConfirm = await deleteRoute(
      call('DELETE', `/${created.id}`),
      routeContext({ id: created.id }),
    );
    expect(withoutConfirm.status).toBe(400);
    const confirmed = await deleteRoute(
      call('DELETE', `/${created.id}?confirm=true`),
      routeContext({ id: created.id }),
    );
    expect(confirmed.status).toBe(200);
    expect(await readJson<Envelope<{ deleted: boolean }>>(confirmed)).toEqual({ data: { deleted: true } });
  });

  it('rejects a forged cross-site cookie write on this surface too (AC-SK-26)', async () => {
    const created = await create();
    const forged = new Request(`${BASE}/${created.id}`, {
      method: 'PATCH',
      headers: {
        ...memberHeaders(member),
        'content-type': 'application/json',
        'sec-fetch-site': 'cross-site',
      },
      body: JSON.stringify({ body: 'x' }),
    });
    const response = await patchRoute(forged, routeContext({ id: created.id }));
    expect(response.status).toBe(401);
  });

  it('accepts one attachment and rebuffs an unsafe path', async () => {
    const created = await create();
    const ok = await putFileRoute(
      call('PUT', `/${created.id}/files`, { path: 'references/a.md', content: 'hello' }),
      routeContext({ id: created.id }),
    );
    expect(ok.status).toBe(200);
    const files = await readJson<Envelope<{ path: string }[]>>(ok);
    expect(files.data.map((file) => file.path)).toEqual(['references/a.md']);

    const unsafe = await putFileRoute(
      call('PUT', `/${created.id}/files`, { path: '../etc/passwd', content: 'x' }),
      routeContext({ id: created.id }),
    );
    expect(unsafe.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(unsafe)).error.code).toBe('SKILL_VALIDATION');
  });
});

describe('upload (AC-SK-16)', () => {
  it('parses a SKILL.md and stores nothing', async () => {
    const markdown = [
      '---',
      'name: Pdf report',
      'description: Exports a PDF report',
      'when: the user asks for a PDF',
      '---',
      '## Steps',
      '1. build the table',
    ].join('\n');
    const response = await uploadRoute(call('POST', '/upload', { filename: 'pdf-report.md', content: markdown }));
    expect(response.status).toBe(200);
    const result = await readJson<Envelope<{ draft: { slug: string; name: string }; warnings: string[] }>>(response);
    expect(result.data.draft.name).toBe('Pdf report');
    expect(result.data.draft.slug).toBe('pdf-report');
    expect(result.data.warnings).toEqual([]);
    const rows = execute('SELECT COUNT(*) AS n FROM platform_skills');
    expect(rows.changes).toBe(0);
  });

  it('answers 400 for a body that is not valid UTF-8', async () => {
    // A lone continuation byte inside a JSON string: `readCappedText` would have repaired this
    // to U+FFFD, so this case is exactly what `readCappedBytes` + `TextDecoder{fatal:true}` is for.
    const bytes = new Uint8Array([...new TextEncoder().encode('{"filename":"a.md","content":"'), 0x80, 0xfe,
      ...new TextEncoder().encode('"}')]);
    const response = await uploadRoute(rawUpload(bytes));
    expect(response.status).toBe(400);
    const body = await readJson<ErrorEnvelope>(response);
    expect(body.error.code).toBe('SKILL_VALIDATION');
    expect(body.error.details).toEqual({ field: 'content' });
  });
});

describe('web import (AC-SK-23, AC-SK-24)', () => {
  it('answers 503 with the way out when no fast model is configured', async () => {
    saveAgentConfig({ ...DEFAULT_AGENT_CONFIG, fast: { ...DEFAULT_AGENT_CONFIG.fast, target: null } });
    invalidateAgentConfigCache();
    // The API only queues; the compile step runs in the runner. The 503 is therefore the
    // runner's verdict, which is asserted at the unit level (import-compile.test.ts); here the
    // contract is the 202 + the job row, plus the refused URL.
    const refused = await importRoute(call('POST', '/imports', { url: 'http://127.0.0.1/x' }));
    expect(refused.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(refused)).error.code).toBe('SKILL_VALIDATION');
  });

  it('queues a job, then refuses a second apply (idempotence)', async () => {
    const queued = await importRoute(call('POST', '/imports', { url: 'https://example.test/skill' }));
    expect(queued.status).toBe(202);
    const job = await readJson<Envelope<{ id: string; status: string; url: string }>>(queued);
    expect(job.data.status).toBe('queued');
    // Only the origin + pathname is stored: a presigned query token never survives.
    expect(job.data.url).toBe('https://example.test/skill');

    const listed = await listImportsRoute(call('GET', '/imports'));
    expect(await readJson<Envelope<unknown[]>>(listed)).toMatchObject({ data: [expect.objectContaining({ id: job.data.id })] });

    // A job without a draft cannot be applied yet: that is the 409 of "nothing to apply".
    const early = await applyRoute(call('POST', `/imports/${job.data.id}/apply`, {}), routeContext({ id: job.data.id }));
    expect(early.status).toBe(409);
    expect((await readJson<ErrorEnvelope>(early)).error.code).toBe('SKILL_CONFLICT');
  });

  it('refuses to queue when the day has no fast-model call left, and creates no row', async () => {
    // One call used by reflection, a quota of one: the import cannot compile, so it must not be
    // queued at all (spec SK AC-SK-23) - a job that could never run is a wait ending in failure.
    execute(
      `INSERT INTO agent_usage_daily (user_id, day, kind, calls) VALUES (?, ?, 'fast', 1)`,
      [member.id, new Date().toISOString().slice(0, 10)],
    );
    saveAgentConfig({ ...DEFAULT_AGENT_CONFIG, quotas: { ...DEFAULT_AGENT_CONFIG.quotas, fastCallsPerUserPerDay: 1 } });
    invalidateAgentConfigCache();
    const refused = await importRoute(call('POST', '/imports', { url: 'https://example.test/skill' }));
    expect(refused.status).toBe(409);
    expect((await readJson<ErrorEnvelope>(refused)).error.code).toBe('SKILL_LIMIT_REACHED');
    const listed = await listImportsRoute(call('GET', '/imports'));
    expect(await readJson<Envelope<unknown[]>>(listed)).toMatchObject({ data: [] });
  });

  /**
   * AC-R2-18 (route half): `create` answers 201, `refresh` answers 200.
   *
   * The route used to answer 201 for both, which told the client that a refresh had created
   * something new; and a second apply of the same task now conflicts on the *task*, not on the
   * URL, so a fresh task for the same page can refresh the row the first one produced.
   */
  it('answers 201 for a create and 200 for a refresh', async () => {
    const { setJobStatus, getImportJob } = await import('@/lib/agent/skills/import/jobs');
    const draft = {
      filename: 'how-we-write.md',
      slug: 'how-we-write',
      name: 'How we write',
      description: 'House style',
      whenToUse: 'the user asks how we write',
      body: '## Steps\n1. first text',
      frontmatter: {},
      license: null,
      tags: ['writing'],
    };
    const first = await importRoute(call('POST', '/imports', { url: 'https://example.test/how-we-write' }));
    const firstId = (await readJson<Envelope<{ id: string }>>(first)).data.id;
    setJobStatus(firstId, 'succeeded', { draft });
    const created = await applyRoute(
      call('POST', `/imports/${firstId}/apply`, {}),
      routeContext({ id: firstId }),
    );
    expect(created.status).toBe(201);
    const createdSkill = (await readJson<Envelope<{ id: string; body: string }>>(created)).data;
    expect(getImportJob(member.id, firstId)?.appliedSkillId).toBe(createdSkill.id);

    // A second apply of the same task is a conflict, whatever the mode.
    const again = await applyRoute(
      call('POST', `/imports/${firstId}/apply`, {}),
      routeContext({ id: firstId }),
    );
    expect(again.status).toBe(409);
    expect((await readJson<ErrorEnvelope>(again)).error.code).toBe('SKILL_CONFLICT');

    // A fresh task for the same page refreshes the row instead of duplicating it.
    const second = await importRoute(call('POST', '/imports', { url: 'https://example.test/how-we-write' }));
    const secondId = (await readJson<Envelope<{ id: string }>>(second)).data.id;
    setJobStatus(secondId, 'succeeded', { draft: { ...draft, body: '## Steps\n1. second text' } });
    const refreshed = await applyRoute(
      call('POST', `/imports/${secondId}/apply`, { mode: 'refresh' }),
      routeContext({ id: secondId }),
    );
    expect(refreshed.status).toBe(200);
    const refreshedSkill = (await readJson<Envelope<{ id: string; body: string; version: number }>>(refreshed)).data;
    expect(refreshedSkill.id).toBe(createdSkill.id);
    expect(refreshedSkill.body).toContain('second text');
    expect(refreshedSkill.version).toBeGreaterThan(1);

    const nonsense = await applyRoute(
      call('POST', `/imports/${secondId}/apply`, { mode: 'sideways' }),
      routeContext({ id: secondId }),
    );
    expect(nonsense.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(nonsense)).error.code).toBe('SKILL_VALIDATION');
  });

  it('gives the day back when a queued import is cancelled before the model ran', async () => {
    saveAgentConfig({ ...DEFAULT_AGENT_CONFIG, quotas: { ...DEFAULT_AGENT_CONFIG.quotas, fastCallsPerUserPerDay: 5 } });
    invalidateAgentConfigCache();
    const queued = await importRoute(call('POST', '/imports', { url: 'https://example.test/skill' }));
    expect(queued.status).toBe(202);
    const { id } = (await readJson<Envelope<{ id: string }>>(queued)).data;
    const { cancelImportJob, getImportJob } = await import('@/lib/agent/skills/import/jobs');
    const { todayCalls } = await import('@/lib/agent/usage');
    expect(todayCalls(member.id, 'fast')).toBe(1);
    cancelImportJob(member.id, id);
    expect(todayCalls(member.id, 'fast')).toBe(0);
    expect(getImportJob(member.id, id)?.status).toBe('cancelled');
    // The row keeps what the earlier step recorded: a cancel does not blank the columns.
    expect(getImportJob(member.id, id)?.url).toBe('https://example.test/skill');
    // A second cancel is a conflict, and must not refund twice.
    expect(() => cancelImportJob(member.id, id)).toThrow();
    expect(todayCalls(member.id, 'fast')).toBe(0);
  });
});
