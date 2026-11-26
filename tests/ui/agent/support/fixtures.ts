import type {
  AgentOverview,
  AgentPrefs,
  AgentRun,
  GeneListItem,
  InboxItem,
  Memory,
  PreviewResult,
} from '@/components/console/agent/agent-types';

export function prefsFixture(patch: Partial<AgentPrefs> = {}): AgentPrefs {
  return {
    enabled: true,
    reflection: true,
    geneUse: true,
    memoryUse: true,
    skillUse: true,
    graphUse: true,
    geneLearning: null,
    memoryLearning: null,
    explicitCommands: true,
    capabilityHints: true,
    onboarded: false,
    disabledByAdmin: false,
    disabledReason: null,
    effective: { geneLearning: 'suggest', memoryLearning: 'suggest' },
    fast: null,
    layerOn: true,
    masterOn: true,
    reveals: [],
    ...patch,
  };
}

export function overviewFixture(patch: Partial<AgentOverview> = {}): AgentOverview {
  return {
    counts: { genes: { published: 0, candidate: 0, archived: 0 }, memories: { active: 0, pending: 0 } },
    week: { injected: 0, reviews: 0, advice: 0, learned: 0 },
    lastRuns: [],
    inbox: 0,
    layerOn: true,
    masterOn: true,
    enabledModels: ['claude-sonnet-4'],
    reflectionMode: 'after',
    reflectionControlGroup: false,
    ...patch,
  };
}

export function runFixture(patch: Partial<AgentRun> = {}): AgentRun {
  return {
    id: 'run_1',
    at: Date.UTC(2026, 10, 20, 14, 3),
    kind: 'inject',
    status: 'ok',
    reason: null,
    model: null,
    keyName: null,
    fastLabel: null,
    inputTokens: null,
    outputTokens: null,
    latencyMs: null,
    turn: null,
    detail: {},
    feedback: null,
    delivery: null,
    ...patch,
  };
}

export function geneFixture(patch: Partial<GeneListItem> = {}): GeneListItem {
  return {
    id: 'gn_abc12345',
    name: 'Commit message style',
    purpose: 'English, imperative, no emoji',
    trigger: 'writing commit messages',
    type: 'knowledge',
    status: 'published',
    trust: 'human',
    pinned: false,
    tags: ['git'],
    revision: 1,
    stats: { served: 12, helped: 3, misleading: 1, reinforced: 0, lastServedAt: null },
    scope: { kind: 'user', keyId: null, keyName: null },
    needsReview: false,
    promotedSkillId: null,
    updatedAt: Date.UTC(2026, 10, 19),
    ...patch,
  };
}

export function memoryFixture(patch: Partial<Memory> = {}): Memory {
  return {
    id: 'mem_abc12345',
    title: 'Package manager',
    summary: 'The user uses pnpm',
    summaryDerived: false,
    body: 'The user uses pnpm; never suggest npm install.',
    tags: [],
    load: 'pinned',
    enabled: true,
    status: 'active',
    source: 'user',
    scope: { kind: 'user', keyId: null, keyName: null },
    why: null,
    signal: null,
    updatedAt: Date.UTC(2026, 10, 19),
    createdAt: Date.UTC(2026, 10, 18),
    ...patch,
  };
}

export function inboxItemFixture(patch: Partial<InboxItem> = {}): InboxItem {
  return {
    kind: 'gene',
    id: 'gn_inbox001',
    name: 'Commit messages in English',
    why: 'You corrected the language twice.',
    signal: 'user_correction',
    preview: 'Use English, imperative mood, no emoji.',
    geneType: 'knowledge',
    createdAt: Date.UTC(2026, 10, 19),
    ...patch,
  };
}

export function previewFixture(patch: Partial<PreviewResult> = {}): PreviewResult {
  return {
    plan: { features: { reflection: false, gene: true, memory: true }, skipped: {} },
    block: '<aragon_agent v="v1">\n<memory>\n- [mem_1] Use pnpm\n</memory>\n</aragon_agent>',
    lastUserText: 'how do I install deps',
    manifest: {
      guidance: [],
      genes: [{ id: 'gn_1', name: 'Install rules', score: 0.62, tier: 1 }],
      memories: [{ id: 'mem_1', title: 'Package manager', score: 0.9, pinned: true }],
      capability: null,
      skills: [],
      units: 120,
      budgetUnits: 3200,
    },
    degraded: [{ id: 'gn_1', kind: 'gene', reason: 'budget' }],
    ...patch,
  };
}
