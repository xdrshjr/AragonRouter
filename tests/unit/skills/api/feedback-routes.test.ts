import { beforeEach, describe, expect, it } from 'vitest';
import { POST as clientFeedback } from '@/app/api/v1/skills/[slug]/feedback/route';
import { POST as memberFeedback } from '@/app/api/me/skills/[id]/feedback/route';
import { POST as adminFeedback } from '@/app/api/admin/skills/[id]/feedback/route';
import { POST as memberState } from '@/app/api/me/skills/[id]/state/route';
import { POST as fromGene } from '@/app/api/me/skills/from-gene/route';
import { createMemberUser, jsonRequest, memberHeaders, adminHeaders, prepareTestEnv, readJson, routeContext } from '../../test-helpers';
import { invalidateAgentConfigCache } from '@/lib/agent/config';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { createApiKeyForActor } from '@/lib/apikeys';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';
import type { SkillDetailDto } from '@/lib/agent/skills/dto';

interface Envelope<T> {
  data: T;
}

interface ErrorEnvelope {
  error: { message: string; code: string; details?: Record<string, unknown> };
}

const BODY = {
  name: 'Report weekly',
  description: 'Writes the weekly report',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md',
};

let member: { id: string };
let other: { id: string };

function headers(): Record<string, string> {
  return memberHeaders({ id: member.id });
}

/** Create through the real service, so the route layer sees a row it did not build itself. */
async function createSkill(body: unknown = BODY): Promise<SkillDetailDto> {
  const { createMemberSkill } = await import('@/lib/agent/skills/service');
  return createMemberSkill({ userId: member.id, isAdmin: false }, body as typeof BODY);
}

/** A client key owned by `member`, for the `ar-` surface. */
function clientKey(): string {
  const created = createApiKeyForActor('feedback-key', { userId: member.id, role: 'member' }, 'key-1');
  return created.key;
}

beforeEach(() => {
  prepareTestEnv();
  invalidateAgentConfigCache();
  resetSkillCacheForTests();
  member = createMemberUser('route-member');
  other = createMemberUser('route-other');
});

describe('POST /api/me/skills/{id}/feedback', () => {
  it('records a verdict and answers counts only', async () => {
    const skill = await createSkill();
    const response = await memberFeedback(
      jsonRequest(`http://localhost/api/me/skills/${skill.id}/feedback`, {
        method: 'POST',
        headers: headers(),
        body: { verdict: 'helped' },
      }),
      routeContext({ id: skill.id }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const payload = (await readJson<Envelope<Record<string, unknown>>>(response)).data;
    expect(payload).toEqual({ helped: 1, misleading: 0, flagged: false, pinCleared: false });
    // A write must not hand back the body: it would look like a read.
    expect(Object.keys(payload)).not.toContain('body');
  });

  it('refuses an unknown verdict with SKILL_VALIDATION', async () => {
    const skill = await createSkill();
    const response = await memberFeedback(
      jsonRequest(`http://localhost/api/me/skills/${skill.id}/feedback`, {
        method: 'POST',
        headers: headers(),
        body: { verdict: 'great' },
      }),
      routeContext({ id: skill.id }),
    );
    expect(response.status).toBe(400);
    const error = await readJson<ErrorEnvelope>(response);
    expect(error.error.code).toBe('SKILL_VALIDATION');
  });

  it('answers 409 SKILL_LIMIT_REACHED on the fourth verdict of one actor (AC-E-10)', async () => {
    const skill = await createSkill();
    const send = async (): Promise<Response> =>
      memberFeedback(
        jsonRequest(`http://localhost/api/me/skills/${skill.id}/feedback`, {
          method: 'POST',
          headers: headers(),
          body: { verdict: 'helped' },
        }),
        routeContext({ id: skill.id }),
      );
    for (let round = 0; round < SKILL_LIMITS.feedbackPerDayPerActor; round += 1) {
      expect((await send()).status).toBe(200);
    }
    const refused = await send();
    // The status and the code are what a client can act on; the sentence is not.
    expect(refused.status).toBe(409);
    const error = await readJson<ErrorEnvelope>(refused);
    expect(error.error.code).toBe('SKILL_LIMIT_REACHED');
    expect(error.error.details).toMatchObject({ limit: SKILL_LIMITS.feedbackPerDayPerActor });
  });

  it('answers 404 for somebody else’s skill and for an unknown id alike', async () => {
    const foreign = await (async () => {
      const { createMemberSkill } = await import('@/lib/agent/skills/service');
      return createMemberSkill({ userId: other.id, isAdmin: false }, BODY);
    })();
    const unknown = await memberFeedback(
      jsonRequest('http://localhost/api/me/skills/sk_missing/feedback', {
        method: 'POST',
        headers: headers(),
        body: { verdict: 'helped' },
      }),
      routeContext({ id: 'sk_missing' }),
    );
    const notMine = await memberFeedback(
      jsonRequest(`http://localhost/api/me/skills/${foreign.id}/feedback`, {
        method: 'POST',
        headers: headers(),
        body: { verdict: 'helped' },
      }),
      routeContext({ id: foreign.id }),
    );
    expect(notMine.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await notMine.text()).toBe(await unknown.text());
  });
});

describe('POST /api/admin/skills/{id}/feedback', () => {
  it('rates a member’s row', async () => {
    const skill = await createSkill();
    const response = await adminFeedback(
      jsonRequest(`http://localhost/api/admin/skills/${skill.id}/feedback`, {
        method: 'POST',
        headers: adminHeaders(),
        body: { verdict: 'misleading', note: 'the template is stale' },
      }),
      routeContext({ id: skill.id }),
    );
    expect(response.status).toBe(200);
    expect((await readJson<Envelope<{ misleading: number }>>(response)).data.misleading).toBe(1);
  });
});

describe('POST /api/v1/skills/{slug}/feedback', () => {
  it('lets a client key rate a visible skill', async () => {
    const skill = await createSkill();
    const { setMemberSkillState } = await import('@/lib/agent/skills/service');
    setMemberSkillState({ userId: member.id, isAdmin: false }, skill.id, 'published');
    resetSkillCacheForTests();
    const key = clientKey();
    const response = await clientFeedback(
      jsonRequest(`http://localhost/api/v1/skills/${skill.slug}/feedback`, {
        method: 'POST',
        headers: { 'x-api-key': key },
        body: { verdict: 'helped' },
      }),
      routeContext({ slug: skill.slug }),
    );
    expect(response.status).toBe(200);
    expect((await readJson<Envelope<{ helped: number }>>(response)).data.helped).toBe(1);
  });

  it('answers the same 404 body for an invisible slug and an unknown one (AC-E-09)', async () => {
    const hidden = await createSkill();
    // Still a draft, so it is not in the client's visible set.
    const key = clientKey();
    const invisible = await clientFeedback(
      jsonRequest(`http://localhost/api/v1/skills/${hidden.slug}/feedback`, {
        method: 'POST',
        headers: { 'x-api-key': key },
        body: { verdict: 'helped' },
      }),
      routeContext({ slug: hidden.slug }),
    );
    const missing = await clientFeedback(
      jsonRequest('http://localhost/api/v1/skills/no-such-slug/feedback', {
        method: 'POST',
        headers: { 'x-api-key': key },
        body: { verdict: 'helped' },
      }),
      routeContext({ slug: 'no-such-slug' }),
    );
    expect(invisible.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await invisible.text()).toBe(await missing.text());
  });

  it('refuses a request with no key at all', async () => {
    const response = await clientFeedback(
      jsonRequest('http://localhost/api/v1/skills/anything/feedback', {
        method: 'POST',
        body: { verdict: 'helped' },
      }),
      routeContext({ slug: 'anything' }),
    );
    expect(response.status).toBe(401);
  });
});

describe('the state route gained the reviewCleared verb (AC-E-24)', () => {
  it('clears a flag, then allows the pin', async () => {
    const skill = await createSkill();
    const { applySkillFeedback } = await import('@/lib/agent/skills/feedback');
    const { adminFeedbackTarget } = await import('@/lib/agent/skills/feedback');
    applySkillFeedback(adminFeedbackTarget(skill.id), {
      verdict: 'outdated',
      actor: { userId: member.id, isAdmin: false },
      actorKeyId: null,
    });
    const pinned = await memberState(
      jsonRequest(`http://localhost/api/me/skills/${skill.id}/state`, {
        method: 'POST',
        headers: headers(),
        body: { pinned: true },
      }),
      routeContext({ id: skill.id }),
    );
    expect(pinned.status).toBe(409);
    const cleared = await memberState(
      jsonRequest(`http://localhost/api/me/skills/${skill.id}/state`, {
        method: 'POST',
        headers: headers(),
        body: { reviewCleared: true },
      }),
      routeContext({ id: skill.id }),
    );
    expect(cleared.status).toBe(200);
    expect((await readJson<Envelope<SkillDetailDto>>(cleared)).data.flagged).toBe(false);
    const again = await memberState(
      jsonRequest(`http://localhost/api/me/skills/${skill.id}/state`, {
        method: 'POST',
        headers: headers(),
        body: { pinned: true },
      }),
      routeContext({ id: skill.id }),
    );
    expect(again.status).toBe(200);
  });

  it('refuses two verbs in one request', async () => {
    const skill = await createSkill();
    const response = await memberState(
      jsonRequest(`http://localhost/api/me/skills/${skill.id}/state`, {
        method: 'POST',
        headers: headers(),
        body: { pinned: true, reviewCleared: true },
      }),
      routeContext({ id: skill.id }),
    );
    expect(response.status).toBe(400);
  });
});

describe('POST /api/me/skills/from-gene', () => {
  it('answers 201 for a new draft and 200 for the repeat', async () => {
    const { createGene } = await import('@/lib/agent/gene/repository');
    const gene = createGene(
      member.id,
      {
        type: 'skill',
        name: 'Refund handling',
        purpose: 'Walk a refund through policy',
        trigger: 'a customer asks for a refund',
        body: 'Steps:\n1. read the order\n\nDone when:\n- filed',
        tags: ['support'],
      },
      { limits: { perUserCap: 300 }, actor: 'user' },
    );
    const first = await fromGene(
      jsonRequest('http://localhost/api/me/skills/from-gene', {
        method: 'POST',
        headers: headers(),
        body: { geneId: gene.id },
      }),
    );
    expect(first.status).toBe(201);
    const second = await fromGene(
      jsonRequest('http://localhost/api/me/skills/from-gene', {
        method: 'POST',
        headers: headers(),
        body: { geneId: gene.id },
      }),
    );
    expect(second.status).toBe(200);
    const a = (await readJson<Envelope<{ skill: SkillDetailDto }>>(first)).data.skill;
    const b = (await readJson<Envelope<{ skill: SkillDetailDto }>>(second)).data.skill;
    expect(b.id).toBe(a.id);
  });

  it('refuses a body without a geneId', async () => {
    const response = await fromGene(
      jsonRequest('http://localhost/api/me/skills/from-gene', {
        method: 'POST',
        headers: headers(),
        body: {},
      }),
    );
    expect(response.status).toBe(400);
  });

  /** AC-E-17 on the wire: the three refusals answer the statuses the design promised. */
  it('answers 400 for an unknown gene and 409 for one that was not accepted', async () => {
    const missing = await fromGene(
      jsonRequest('http://localhost/api/me/skills/from-gene', {
        method: 'POST',
        headers: headers(),
        body: { geneId: 'gen_missing' },
      }),
    );
    expect(missing.status).toBe(400);
    expect((await readJson<ErrorEnvelope>(missing)).error.code).toBe('SKILL_VALIDATION');

    const { createGene } = await import('@/lib/agent/gene/repository');
    const gene = createGene(
      member.id,
      {
        type: 'skill',
        name: 'Refund handling',
        purpose: 'Walk a refund through policy',
        trigger: 'a customer asks for a refund',
        body: 'Steps:\n1. read the order\n\nDone when:\n- filed',
        tags: ['support'],
      },
      { limits: { perUserCap: 300 }, actor: 'learner', status: 'candidate' },
    );
    // A candidate has not been accepted yet: promoting it would publish an unreviewed draft.
    const notAccepted = await fromGene(
      jsonRequest('http://localhost/api/me/skills/from-gene', {
        method: 'POST',
        headers: headers(),
        body: { geneId: gene.id },
      }),
    );
    expect(notAccepted.status).toBe(409);
    expect((await readJson<ErrorEnvelope>(notAccepted)).error.code).toBe('SKILL_CONFLICT');
  });
});

describe('the daily cap is the documented one', () => {
  it('is three verdicts per skill per actor', () => {
    expect(SKILL_LIMITS.feedbackPerDayPerActor).toBe(3);
  });
});
