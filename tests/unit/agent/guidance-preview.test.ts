import { beforeEach, describe, expect, it } from 'vitest';
import { queryOne } from '@/lib/db';
import { invalidateAgentConfigCache, loadAgentConfig, mergeAgentConfig, saveAgentConfig } from '@/lib/agent/config';
import { createGuidance } from '@/lib/agent/guidance/repository';
import { dryRunGuidance, readDryRunRequest } from '@/lib/agent/guidance/preview';
import { assembleInjection } from '@/lib/agent/inject/assemble';
import { toConversation } from '@/lib/agent/member-service';
import type { AgentPlan } from '@/lib/agent/types';
import { setupStore } from './helpers/store';

const ADMIN = 'admin-1';

function enableGuidance(extra: Record<string, unknown> = {}): void {
  saveAgentConfig(mergeAgentConfig(loadAgentConfig(), { enabled: true, guidance: { enabled: true, ...extra } }));
}

function livePlan(tier: AgentPlan['tier'], isAdmin: boolean): AgentPlan {
  return {
    userId: 'u', keyId: 'console', modelKey: 'Claude-Test', isAdmin, tier, guidance: true,
    features: { reflection: false, gene: false, memory: false }, capability: false, skill: false, graph: false,
    learning: { gene: 'off', memory: 'off' }, fast: null,
    reflection: { mode: 'after', everyTurns: 3, contextTurns: 3, maxChars: 600, maxPerConversation: 8, when: 'agentic', focus: '', ttlSec: 600 },
    placement: 'tail', skipped: {},
  };
}

function request(tier: string, message = 'how do I write a git commit message') {
  return readDryRunRequest({ model: 'claude-test', tier, message });
}

beforeEach(() => {
  setupStore();
  invalidateAgentConfigCache();
});

describe('guidance dry-run (AC-89)', () => {
  it('produces the same bytes as the live assembly for the same input', () => {
    enableGuidance();
    createGuidance({ title: 'Terms', body: 'glossary of internal terms', always: true }, ADMIN, 1);
    createGuidance({ title: 'Commit style', body: 'git commit messages use the imperative mood', tags: ['git'] }, ADMIN, 2);
    createGuidance({ title: 'Premium only', body: 'git commit premium', tiers: ['premium'], always: true }, ADMIN, 3);
    for (const [tier, isAdmin, label] of [['basic', false, 'basic'], ['premium', false, 'premium'], ['premium', true, 'admin']] as const) {
      const req = request(label);
      const conv = toConversation(req);
      if (!conv) throw new Error('no conversation');
      const live = assembleInjection({ plan: livePlan(tier, isAdmin), conv, config: loadAgentConfig(), review: null, notice: null });
      const dry = dryRunGuidance(req);
      expect(dry.block).toBe(live.composition.text);
      expect(dry.picks.map((pick) => pick.id)).toEqual(live.composition.plan.guidance.map((entry) => entry.id));
    }
  });

  it('works while guidance is switched off and says so', () => {
    createGuidance({ title: 'Terms', body: 'glossary', always: true }, ADMIN);
    const dry = dryRunGuidance(request('basic'));
    expect(dry.enabled).toBe(false);
    expect(dry.picks).toHaveLength(1);
  });

  it('explains every entry that is not delivered, including the budget (RV3-17)', () => {
    enableGuidance({ budgetUnits: 40 });
    createGuidance({ title: 'Draft', body: 'git draft', enabled: false }, ADMIN);
    createGuidance({ title: 'Other model', body: 'git', models: ['gpt-x'] }, ADMIN);
    createGuidance({ title: 'Premium', body: 'git', tiers: ['premium'] }, ADMIN);
    createGuidance({ title: 'Kubernetes', body: 'ingress annotations and helm charts' }, ADMIN);
    createGuidance({ title: 'Long rule', body: 'g'.repeat(300), always: true }, ADMIN);
    createGuidance({ title: 'Short rule', body: 'be brief', always: true }, ADMIN);
    const dry = dryRunGuidance(request('basic'));
    expect(Object.fromEntries(dry.excluded.map((entry) => [entry.title, entry.reason]))).toEqual({
      Draft: 'disabled',
      'Other model': 'model',
      Premium: 'tier',
      Kubernetes: 'not_relevant',
      'Long rule': 'budget',
    });
    expect(dry.picks.map((pick) => pick.title)).toEqual(['Short rule']);
    expect(dry.budgetUnits).toBe(40);
  });

  it('writes nothing: no audit, no activity, no served count', () => {
    enableGuidance();
    createGuidance({ title: 'Terms', body: 'glossary', always: true }, ADMIN);
    const count = (table: string) => queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)?.n;
    const before = [count('agent_audit'), count('agent_runs'), queryOne<{ n: number }>('SELECT served_count AS n FROM agent_org_guidance')?.n];
    dryRunGuidance(request('basic'));
    expect([count('agent_audit'), count('agent_runs'), queryOne<{ n: number }>('SELECT served_count AS n FROM agent_org_guidance')?.n]).toEqual(before);
  });

  it('validates the request like the member preview and requires a known tier', () => {
    expect(() => readDryRunRequest({ model: 'm', message: 'hi', tier: 'gold' })).toThrow();
    expect(() => readDryRunRequest({ model: '', message: 'hi', tier: 'basic' })).toThrow();
    expect(() => readDryRunRequest({ model: 'm', message: 'x'.repeat(8001), tier: 'basic' })).toThrow();
  });
});
