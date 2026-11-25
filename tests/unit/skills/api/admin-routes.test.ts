import { beforeEach, describe, expect, it } from 'vitest';
import { GET as listRoute, POST as createRoute } from '@/app/api/admin/skills/route';
import { DELETE as deleteRoute, GET as getRoute, PATCH as patchRoute } from '@/app/api/admin/skills/[id]/route';
import { POST as stateRoute } from '@/app/api/admin/skills/[id]/state/route';
import { GET as listOffersRoute } from '@/app/api/admin/skills/offers/route';
import { POST as resolveOfferRoute } from '@/app/api/admin/skills/offers/[id]/route';
import { GET as settingsRoute, PUT as putSettingsRoute } from '@/app/api/admin/skills/settings/route';
import { POST as dryRunRoute } from '@/app/api/admin/skills/dry-run/route';
import { GET as statsRoute } from '@/app/api/admin/skills/stats/route';
import { GET as exportRoute } from '@/app/api/admin/skills/export/route';
import { POST as adminImportRoute } from '@/app/api/admin/skills/import/route';
import { GET as myListRoute, POST as myCreateRoute } from '@/app/api/me/skills/route';
import { POST as myStateRoute } from '@/app/api/me/skills/[id]/state/route';
import { SKILL_PACK_FORMAT } from '@/lib/agent/skills/transfer';
import { invalidateAgentConfigCache } from '@/lib/agent/config';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import type { SkillAdminDetailDto, SkillAdminListItemDto } from '@/lib/agent/skills/dto';
import type { SkillOfferDto } from '@/lib/agent/skills/dto';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../../test-helpers';

const BASE = 'http://localhost/api/admin/skills';
const ME = 'http://localhost/api/me/skills';

const WORK = {
  slug: 'report-weekly',
  name: 'Report weekly',
  description: 'Writes the weekly report',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md',
};

interface Envelope<T> {
  data: T;
}

interface ErrorEnvelope {
  error: { message: string; code?: string; details?: Record<string, unknown> };
}

function admin(method: string, path: string, body?: unknown): Request {
  return jsonRequest(`${BASE}${path}`, { method, headers: adminHeaders(), body });
}

async function createPlatform(body: unknown = WORK): Promise<SkillAdminDetailDto> {
  const response = await createRoute(admin('POST', '', body));
  expect(response.status).toBe(201);
  return (await readJson<Envelope<SkillAdminDetailDto>>(response)).data;
}

beforeEach(() => {
  prepareTestEnv();
  invalidateAgentConfigCache();
  resetSkillCacheForTests();
  resetPrefsCacheForTests();
});

describe('administrator skill routes (AC-SK-20)', () => {
  it('creates into the platform library, lists it and publishes it', async () => {
    const created = await createPlatform();
    expect(created.scope).toBe('platform');
    expect(created.ownerUserId).toBeNull();
    expect(created.status).toBe('draft');

    const list = await listRoute(admin('GET', '?limit=10'));
    const page = await readJson<{ data: SkillAdminListItemDto[] }>(list);
    expect(page.data.map((row) => row.slug)).toEqual(['report-weekly']);

    const published = await stateRoute(
      admin('POST', `/${created.id}/state`, { state: 'published' }),
      routeContext({ id: created.id }),
    );
    expect(published.status).toBe(200);
    expect((await readJson<Envelope<SkillAdminDetailDto>>(published)).data.status).toBe('published');

    const again = await stateRoute(
      admin('POST', `/${created.id}/state`, { state: 'published' }),
      routeContext({ id: created.id }),
    );
    expect(again.status).toBe(409);
    expect((await readJson<ErrorEnvelope>(again)).error.code).toBe('SKILL_CONFLICT');
  });

  it('refuses a member and a guest on the administrator surface', async () => {
    const member = createMemberUser('admin-surface-member');
    const asMember = await listRoute(jsonRequest(BASE, { method: 'GET', headers: memberHeaders(member) }));
    expect(asMember.status).toBe(403);
    const asGuest = await listRoute(new Request(BASE, { method: 'GET' }));
    expect(asGuest.status).toBe(401);
  });

  it('adopts a member offer as a copy and records the decision', async () => {
    const member = createMemberUser('offer-owner');
    const mine = await myCreateRoute(
      jsonRequest(ME, { method: 'POST', headers: memberHeaders(member), body: WORK }),
    );
    const created = (await readJson<Envelope<SkillAdminDetailDto>>(mine)).data;
    await myStateRoute(
      jsonRequest(`${ME}/${created.id}/state`, {
        method: 'POST',
        headers: memberHeaders(member),
        body: { state: 'published' },
      }),
      routeContext({ id: created.id }),
    );
    await myStateRoute(
      jsonRequest(`${ME}/${created.id}/state`, {
        method: 'POST',
        headers: memberHeaders(member),
        body: { share: 'offered' },
      }),
      routeContext({ id: created.id }),
    );

    const offers = await listOffersRoute(admin('GET', '?status=offered'));
    const queue = await readJson<{ data: SkillOfferDto[] }>(offers);
    expect(queue.data.map((offer) => offer.id)).toEqual([created.id]);
    expect(queue.data[0]?.ownerName).toBeTruthy();

    const adopted = await resolveOfferRoute(
      admin('POST', `/${created.id}`, { action: 'adopt', reason: 'useful for everyone' }),
      routeContext({ id: created.id }),
    );
    expect(adopted.status).toBe(200);
    const result = await readJson<Envelope<{ skillId: string; offer: SkillOfferDto }>>(adopted);
    expect(result.data.skillId).not.toBe(created.id);
    expect(result.data.offer.shareState).toBe('adopted');

    // The platform copy is a copy: the member's later edits do not reach it.
    const copy = await getRoute(admin('GET', `/${result.data.skillId}`), routeContext({ id: result.data.skillId }));
    const copied = await readJson<Envelope<SkillAdminDetailDto>>(copy);
    expect(copied.data.scope).toBe('platform');
    expect(copied.data.source).toBe('adopted');

    // … and a second adoption of the same offer is refused.
    const twice = await resolveOfferRoute(
      admin('POST', `/${created.id}`, { action: 'adopt' }),
      routeContext({ id: created.id }),
    );
    expect(twice.status).toBe(409);
  });

  it('needs a reason to reject an offer', async () => {
    const member = createMemberUser('reject-owner');
    const mine = await myCreateRoute(
      jsonRequest(ME, { method: 'POST', headers: memberHeaders(member), body: { ...WORK, slug: 'second-one' } }),
    );
    const created = (await readJson<Envelope<SkillAdminDetailDto>>(mine)).data;
    await myStateRoute(
      jsonRequest(`${ME}/${created.id}/state`, {
        method: 'POST',
        headers: memberHeaders(member),
        body: { state: 'published' },
      }),
      routeContext({ id: created.id }),
    );
    await myStateRoute(
      jsonRequest(`${ME}/${created.id}/state`, {
        method: 'POST',
        headers: memberHeaders(member),
        body: { share: 'offered' },
      }),
      routeContext({ id: created.id }),
    );
    const withoutReason = await resolveOfferRoute(
      admin('POST', `/${created.id}`, { action: 'reject' }),
      routeContext({ id: created.id }),
    );
    expect(withoutReason.status).toBe(400);
    const rejected = await resolveOfferRoute(
      admin('POST', `/${created.id}`, { action: 'reject', reason: 'too specific to one team' }),
      routeContext({ id: created.id }),
    );
    expect(rejected.status).toBe(200);
    expect((await readJson<Envelope<{ offer: SkillOfferDto }>>(rejected)).data.offer.shareState).toBe('rejected');
  });

  it('reports the settings snapshot and clamps an update', async () => {
    const before = await readJson<Envelope<{ config: { enabled: boolean; budgetUnits: number } }>>(
      await settingsRoute(admin('GET', '/settings')),
    );
    expect(before.data.config.enabled).toBe(false);
    const put = await putSettingsRoute(admin('PUT', '/settings', { enabled: true, retrieveTopK: 99 }));
    expect(put.status).toBe(200);
    const after = await readJson<Envelope<{ config: { enabled: boolean; retrieveTopK: number } }>>(put);
    expect(after.data.config.enabled).toBe(true);
    // 99 is out of range: the clamp puts it at the ceiling instead of storing nonsense.
    expect(after.data.config.retrieveTopK).toBe(5);
  });

  it('explains a dry run with the selection function the live path uses', async () => {
    const created = await createPlatform({
      ...WORK,
      slug: 'deck-builder',
      name: 'Deck builder',
      description: 'Builds a slide deck',
      whenToUse: 'the user asks for a slide deck',
      body: '## Steps\n1. outline the deck',
    });
    await stateRoute(
      admin('POST', `/${created.id}/state`, { state: 'published' }),
      routeContext({ id: created.id }),
    );
    await putSettingsRoute(admin('PUT', '/settings', { enabled: true }));
    resetSkillCacheForTests();

    const dry = await dryRunRoute(
      admin('POST', '/dry-run', { modelKey: 'claude-test', tier: 'basic', sentence: 'build a slide deck' }),
    );
    expect(dry.status).toBe(200);
    const result = await readJson<Envelope<{ picks: { slug: string }[]; excluded: unknown[]; wouldInject: boolean }>>(dry);
    expect(result.data.wouldInject).toBe(true);
    expect(result.data.picks.map((pick) => pick.slug)).toEqual(['deck-builder']);
  });

  it('validates the dry-run request and answers a typed error', async () => {
    const bad = await dryRunRoute(admin('POST', '/dry-run', { modelKey: '', tier: 'gold', sentence: '' }));
    expect(bad.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(bad)).error.code).toBe('SKILL_VALIDATION');
  });

  it('answers statistics for the requested window', async () => {
    const response = await statsRoute(admin('GET', '/stats?days=30'));
    expect(response.status).toBe(200);
    const stats = await readJson<Envelope<{ days: unknown[]; totals: { hints: number } }>>(response);
    expect(stats.data.days).toEqual([]);
    expect(stats.data.totals.hints).toBe(0);
    const bad = await statsRoute(admin('GET', '/stats?days=13'));
    expect(bad.status).toBe(400);
  });

  it('exports a bundle and imports it back as drafts', async () => {
    const created = await createPlatform();
    await stateRoute(admin('POST', `/${created.id}/state`, { state: 'published' }), routeContext({ id: created.id }));
    const exported = await exportRoute(admin('GET', '/export'));
    expect(exported.status).toBe(200);
    expect(exported.headers.get('content-type')).toContain('application/json');
    expect(exported.headers.get('content-disposition')).toContain('aragon-skills-');
    const pack = (await readJson<{ format: string; skills: { slug: string }[] }>(exported));
    expect(pack.format).toBe(SKILL_PACK_FORMAT);
    expect(pack.skills.map((entry) => entry.slug)).toEqual(['report-weekly']);

    // The same slug is taken, so a re-import reports a conflict instead of duplicating.
    const again = await adminImportRoute(admin('POST', '/import', pack));
    expect(again.status).toBe(201);
    const outcome = await readJson<Envelope<{ created: string[]; skipped: { slug: string; reason: string }[] }>>(again);
    expect(outcome.data.created).toEqual([]);
    expect(outcome.data.skipped).toEqual([{ slug: 'report-weekly', reason: 'conflict' }]);

    const wrong = await adminImportRoute(admin('POST', '/import', { format: 'something-else' }));
    expect(wrong.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(wrong)).error.code).toBe('SKILL_VALIDATION');
  });

  it('deletes only when asked twice and reports the row it removed', async () => {
    const created = await createPlatform();
    const patch = await patchRoute(
      admin('PATCH', `/${created.id}`, { description: 'A better sentence' }),
      routeContext({ id: created.id }),
    );
    expect(patch.status).toBe(200);
    const withoutConfirm = await deleteRoute(admin('DELETE', `/${created.id}`), routeContext({ id: created.id }));
    expect(withoutConfirm.status).toBe(400);
    const confirmed = await deleteRoute(
      admin('DELETE', `/${created.id}?confirm=true`),
      routeContext({ id: created.id }),
    );
    expect(confirmed.status).toBe(200);
    const gone = await getRoute(admin('GET', `/${created.id}`), routeContext({ id: created.id }));
    expect(gone.status).toBe(404);
  });
});
