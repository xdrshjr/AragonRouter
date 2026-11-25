import { beforeEach, describe, expect, it } from 'vitest';
import {
  AGENT_BLOCK_VERSION,
  AGENT_BLOCK_VERSION_CAP,
  AGENT_BLOCK_VERSION_CAP_SKILL,
  AGENT_BLOCK_VERSION_ORG,
  AGENT_BLOCK_VERSION_ORG_CAP,
  AGENT_BLOCK_VERSION_ORG_CAP_SKILL,
  AGENT_BLOCK_VERSION_ORG_SKILL,
  AGENT_BLOCK_VERSION_SKILL,
  SKILL_CARD_VERSION,
} from '@/lib/agent/limits';
import { blockVersion } from '@/lib/agent/inject/blocks';
import { appliedCode, beginAgentTurn, headerValue } from '@/lib/agent/pipeline';
import { loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { resetPolicyCachesForTests, upsertModelPolicy } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { resetSkillCacheForTests } from '@/lib/agent/skills/cache';
import { resetSkipCountersForTests, skipCounters } from '@/lib/agent/counters';
import { insertSkill, setSkillState } from '@/lib/agent/skills/repository';
import { validateSkillInput } from '@/lib/agent/skills/validate';
import { createMemberUser, prepareTestEnv } from '../test-helpers';

const MODEL = 'claude-skills';

interface Turned {
  applied: string | null;
  active: boolean;
  body: Record<string, unknown>;
}

function turnFor(content: string, headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'ar-client', ...headers },
    body: JSON.stringify({ model: MODEL, max_tokens: 64, messages: [{ role: 'user', content }] }),
  });
}

function start(content = 'please write the weekly report', headers: Record<string, string> = {}): Turned {
  const turn = beginAgentTurn({
    protocol: 'anthropic',
    request: turnFor(content, headers),
    body: { model: MODEL, max_tokens: 64, messages: [{ role: 'user', content }] },
    apiKeyId: 'key-1',
    ownerUserId: member.id,
    conversationHint: null,
  });
  return { applied: turn.applied, active: turn.active, body: turn.body };
}

/** How often one skip reason was counted in this process (the counter keeps an array). */
function skipCount(reason: string): number {
  const row = skipCounters().snapshot().find((entry) => entry.reason === reason);
  return row?.count ?? 0;
}

function envelopeOf(body: Record<string, unknown>): string {
  return JSON.stringify(body);
}

let member: { id: string };

function publishSkill(name = 'Report weekly'): void {
  const skill = insertSkill(
    member.id,
    member.id,
    validateSkillInput({
      name,
      description: 'Writes the weekly report from the template',
      whenToUse: 'the user asks for the weekly report',
      body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
    }),
  );
  setSkillState(member.id, skill.id, 'published', member.id);
  resetSkillCacheForTests();
}

beforeEach(() => {
  prepareTestEnv();
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetSkipCountersForTests();
  resetSkillCacheForTests();
  member = createMemberUser('skill-pipeline-member');
});

describe('the envelope version tag (AC-SK-11)', () => {
  it('spells all eight combinations and keeps the four older ones byte for byte', () => {
    expect(blockVersion({ org: false, cap: false })).toBe(AGENT_BLOCK_VERSION);
    expect(blockVersion({ org: true, cap: false })).toBe(AGENT_BLOCK_VERSION_ORG);
    expect(blockVersion({ org: false, cap: true })).toBe(AGENT_BLOCK_VERSION_CAP);
    expect(blockVersion({ org: true, cap: true })).toBe(AGENT_BLOCK_VERSION_ORG_CAP);
    expect(blockVersion({ org: false, cap: false, skill: true })).toBe(AGENT_BLOCK_VERSION_SKILL);
    expect(blockVersion({ org: true, cap: false, skill: true })).toBe(AGENT_BLOCK_VERSION_ORG_SKILL);
    expect(blockVersion({ org: false, cap: true, skill: true })).toBe(AGENT_BLOCK_VERSION_CAP_SKILL);
    expect(blockVersion({ org: true, cap: true, skill: true })).toBe(AGENT_BLOCK_VERSION_ORG_CAP_SKILL);
    // Fixed literals: a bump has to be a deliberate edit of both the constant and this test.
    expect([
      AGENT_BLOCK_VERSION,
      AGENT_BLOCK_VERSION_ORG,
      AGENT_BLOCK_VERSION_CAP,
      AGENT_BLOCK_VERSION_ORG_CAP,
      AGENT_BLOCK_VERSION_SKILL,
      AGENT_BLOCK_VERSION_ORG_SKILL,
      AGENT_BLOCK_VERSION_CAP_SKILL,
      AGENT_BLOCK_VERSION_ORG_CAP_SKILL,
    ]).toEqual([
      'v1-2026-11',
      'v1-2026-11+org',
      'v1-2026-11+cap',
      'v1-2026-11+org+cap',
      'v1-2026-11+sk',
      'v1-2026-11+org+sk',
      'v1-2026-11+cap+sk',
      'v1-2026-11+org+cap+sk',
    ]);
    expect(SKILL_CARD_VERSION).toBe('sk-v1');
  });

  it('keeps skill=false identical to the tag printed before this feature', () => {
    for (const org of [false, true]) {
      for (const cap of [false, true]) {
        expect(blockVersion({ org, cap, skill: false })).toBe(blockVersion({ org, cap }));
      }
    }
  });
});

describe('the counter segments (AC-SK-28)', () => {
  it('appends s<n> after c<n> and keeps every older segment in place', () => {
    expect(appliedCode({ review: true, genes: 2, memories: 1, guidance: 0 })).toBe('r1g2m1');
    expect(appliedCode({ review: true, genes: 2, memories: 1, guidance: 1, capabilities: 1 })).toBe('r1o1c1g2m1');
    expect(appliedCode({ review: false, genes: 0, memories: 0, guidance: 0, skills: 3 })).toBe('s3');
    expect(headerValue({ review: true, genes: 0, memories: 0, guidance: 0 })).toBe('reflection');
    expect(headerValue({ review: true, genes: 0, memories: 0, guidance: 0, skills: 2 })).toBe(
      'reflection; skill=2',
    );
  });
});

describe('the pipeline with the skill layer (AC-SK-03, AC-SK-05)', () => {
  it('is a passthrough while the master switch is off, and writes no card', () => {
    publishSkill();
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true }));
    upsertModelPolicy(MODEL, { reflection: false, gene: false, memory: false });
    const turned = start();
    // Nothing else is on either, so the plan is rejected and the body is forwarded as it came.
    expect(turned.active).toBe(false);
    expect(turned.applied).toBeNull();
    expect(envelopeOf(turned.body)).not.toContain('aragon_skills');
    expect(skipCount('skill_master_off')).toBe(0);
  });

  it('injects a card when the layer is on and counts it in both segments', () => {
    publishSkill();
    saveAgentConfig(
      mergeAgentConfig(loadAgentConfig(), { enabled: true, skill: { enabled: true } }),
    );
    upsertModelPolicy(MODEL, { reflection: false, gene: false, memory: false });
    const turned = start();
    expect(turned.active).toBe(true);
    expect(turned.applied).toBe('s1');
    expect(envelopeOf(turned.body)).toContain('aragon_skills');
    expect(envelopeOf(turned.body)).toContain('sk-v1');
    expect(envelopeOf(turned.body)).toContain('report-weekly');
  });

  it('turns every card off for one request with the header, and nothing else', () => {
    publishSkill();
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true, skill: { enabled: true } }));
    upsertModelPolicy(MODEL, { reflection: false, gene: false, memory: false });
    const off = start('please write the weekly report', { 'x-aragon-skills': 'off' });
    expect(off.applied ?? '').not.toContain('s');
    expect(envelopeOf(off.body)).not.toContain('aragon_skills');
    expect(skipCount('skill_header_off')).toBe(1);
  });

  it('lets the header promote a slug the selector would otherwise leave out (AC-SK-05)', () => {
    // Two published skills, one matching card slot (retrieveTopK stays 1 for this case), and a
    // sentence that matches the *other* one: the promoted slug wins the slot by ordering only.
    const weak = insertSkill(
      member.id,
      member.id,
      validateSkillInput({
        name: 'Deploy release',
        description: 'Ships a build',
        whenToUse: 'the user asks to deploy',
        body: '## Steps\n1. run the pipeline',
      }),
    );
    setSkillState(member.id, weak.id, 'published', member.id);
    publishSkill();
    saveAgentConfig(
      mergeAgentConfig(loadAgentConfig(), {
        enabled: true,
        skill: { enabled: true, retrieveTopK: 1 },
      }),
    );
    upsertModelPolicy(MODEL, { reflection: false, gene: false, memory: false });
    resetSkillCacheForTests();
    // Without the header the request's own words decide.
    expect(envelopeOf(start('please write the weekly report').body)).toContain('report-weekly');
    resetSkillCacheForTests();
    const promoted = start('please write the weekly report', { 'x-aragon-skills': 'deploy-release' });
    expect(envelopeOf(promoted.body)).toContain('deploy-release');
    expect(envelopeOf(promoted.body)).not.toContain('report-weekly');
  });

  it('is closed by x-aragon-agent: off as well, without reading the skill header', () => {
    publishSkill();
    saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true, skill: { enabled: true } }));
    upsertModelPolicy(MODEL, { reflection: false, gene: false, memory: false });
    const turned = start('please write the weekly report', {
      'x-aragon-agent': 'off',
      'x-aragon-skills': 'report-weekly',
    });
    expect(turned.active).toBe(false);
    expect(envelopeOf(turned.body)).not.toContain('aragon_skills');
    expect(skipCount('skill_header_off')).toBe(0);
  });
});
