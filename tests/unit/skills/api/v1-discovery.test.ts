import { beforeEach, describe, expect, it } from 'vitest';
import { GET as indexRoute } from '@/app/api/v1/skills/route';
import { GET as fullRoute } from '@/app/api/v1/skills/[slug]/route';
import { GET as shareRoute } from '@/app/api/skills/share/[token]/route';
import { POST as createRoute } from '@/app/api/me/skills/route';
import { POST as stateRoute } from '@/app/api/me/skills/[id]/state/route';
import { POST as mintRoute } from '@/app/api/me/skills/[id]/shares/route';
import { createApiKeyForActor } from '@/lib/apikeys';
import { newId } from '@/lib/agent/skills/ids';
import { invalidateAgentConfigCache } from '@/lib/agent/config';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { queryOne } from '@/lib/db';
import type { SkillDetailDto } from '@/lib/agent/skills/dto';
import {
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../../test-helpers';

const ME = 'http://localhost/api/me/skills';

const WORK = {
  name: 'Report weekly',
  description: 'Writes the weekly report from the template',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
};

interface Envelope<T> {
  data: T;
}

let member: { id: string };
let key: string;

function keyed(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost${path}`, { method: 'GET', headers: { 'x-api-key': key, ...headers } });
}

/** Create + publish one skill for the member, so the client surface has something to serve. */
async function published(body: unknown = WORK): Promise<SkillDetailDto> {
  const created = await readJson<Envelope<SkillDetailDto>>(
    await createRoute(jsonRequest(ME, { method: 'POST', headers: memberHeaders(member), body })),
  );
  await stateRoute(
    jsonRequest(`${ME}/${created.data.id}/state`, {
      method: 'POST',
      headers: memberHeaders(member),
      body: { state: 'published' },
    }),
    routeContext({ id: created.data.id }),
  );
  return created.data;
}

beforeEach(() => {
  prepareTestEnv();
  invalidateAgentConfigCache();
  resetSkillCacheForTests();
  resetPrefsCacheForTests();
  member = createMemberUser('discovery-member');
  key = createApiKeyForActor('discovery key', { userId: member.id, role: 'member' }, newId('skimp')).key;
});

describe('client discovery surface (AC-SK-06, AC-SK-27)', () => {
  it('lists what the key may see, with the units of the full card', async () => {
    await published();
    const response = await indexRoute(keyed('/api/v1/skills'));
    expect(response.status).toBe(200);
    const list = await readJson<{ object: string; data: { slug: string; units: number }[]; has_more: boolean }>(response);
    expect(list.object).toBe('list');
    expect(list.data.map((item) => item.slug)).toEqual(['report-weekly']);
    expect(list.data[0]?.units).toBeGreaterThan(0);
    expect(list.has_more).toBe(false);
  });

  it('serves the same 404 for a foreign private skill and for a slug that does not exist', async () => {
    const mine = await published();
    const other = createMemberUser('discovery-other');
    const otherKey = createApiKeyForActor('other key', { userId: other.id, role: 'member' }, newId('skimp')).key;

    const foreign = await fullRoute(keyed(`/api/v1/skills/${mine.slug}`, { 'x-api-key': otherKey }), {
      params: Promise.resolve({ slug: mine.slug }),
    });
    const missing = await fullRoute(keyed('/api/v1/skills/no-such-skill'), {
      params: Promise.resolve({ slug: 'no-such-skill' }),
    });
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    const foreignBody = await foreign.text();
    const missingBody = await missing.text();
    expect(foreignBody).toBe(missingBody);
    expect(foreignBody).toContain('SKILL_NOT_FOUND');
  });

  it('serves markdown with an ETag, counts the read and answers 304 on a match', async () => {
    const skill = await published();
    const first = await fullRoute(keyed(`/api/v1/skills/${skill.slug}`), {
      params: Promise.resolve({ slug: skill.slug }),
    });
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toContain('text/markdown');
    expect(first.headers.get('cache-control')).toContain('max-age=60');
    const etag = first.headers.get('etag');
    expect(etag).toMatch(/^"[0-9a-f]{16}"$/);
    const text = await first.text();
    expect(text.startsWith('---')).toBe(true);
    expect(text).toContain('name: Report weekly');
    // No internal identity in the public document.
    expect(text).not.toContain(member.id);
    expect(text).not.toContain(skill.id);

    const second = await fullRoute(
      keyed(`/api/v1/skills/${skill.slug}`, { 'if-none-match': etag ?? '' }),
      { params: Promise.resolve({ slug: skill.slug }) },
    );
    expect(second.status).toBe(304);

    const row = queryOne<{ fetched_count: number }>(
      'SELECT fetched_count FROM platform_skills WHERE slug = ?',
      [skill.slug],
    );
    expect(Number(row?.fetched_count)).toBe(2);
  });

  it('hides an archived skill from both the index and the document route', async () => {
    const skill = await published();
    await stateRoute(
      jsonRequest(`${ME}/${skill.id}/state`, {
        method: 'POST',
        headers: memberHeaders(member),
        body: { state: 'archived' },
      }),
      routeContext({ id: skill.id }),
    );
    resetSkillCacheForTests();
    const list = await readJson<{ data: unknown[] }>(await indexRoute(keyed('/api/v1/skills')));
    expect(list.data).toEqual([]);
    const doc = await fullRoute(keyed(`/api/v1/skills/${skill.slug}`), {
      params: Promise.resolve({ slug: skill.slug }),
    });
    expect(doc.status).toBe(404);
  });

  it('refuses a request without a key', async () => {
    const response = await indexRoute(new Request('http://localhost/api/v1/skills'));
    expect(response.status).toBe(401);
  });
});

describe('public share links (AC-SK-19)', () => {
  it('serves the published markdown once per use and then answers 404', async () => {
    const skill = await published();
    const minted = await mintRoute(
      jsonRequest(`${ME}/${skill.id}/shares`, {
        method: 'POST',
        headers: memberHeaders(member),
        body: { expiresInDays: 7, maxUses: 1 },
      }),
      routeContext({ id: skill.id }),
    );
    expect(minted.status).toBe(201);
    const issued = await readJson<Envelope<{ token: string; share: { hint: string } }>>(minted);
    expect(issued.data.token).toMatch(/^arsk_[0-9a-f]{32}$/);

    const first = await shareRoute(new Request(`http://localhost/api/skills/share/${issued.data.token}`), {
      params: Promise.resolve({ token: issued.data.token }),
    });
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-store');
    expect(first.headers.get('x-robots-tag')).toContain('noindex');
    expect(first.headers.get('referrer-policy')).toBe('no-referrer');
    expect(await first.text()).toContain('## Steps');

    const exhausted = await shareRoute(new Request(`http://localhost/api/skills/share/${issued.data.token}`), {
      params: Promise.resolve({ token: issued.data.token }),
    });
    expect(exhausted.status).toBe(404);

    const unknown = await shareRoute(new Request('http://localhost/api/skills/share/arsk_00000000000000000000000000000000'), {
      params: Promise.resolve({ token: 'arsk_00000000000000000000000000000000' }),
    });
    expect(unknown.status).toBe(404);
    expect((await unknown.json()).error.code).toBe('SKILL_NOT_FOUND');
  });
});
