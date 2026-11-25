import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compileDraft, COMPILE_PROMPT_VERSION } from '@/lib/agent/skills/import/compile';
import { saveAgentConfig, DEFAULT_AGENT_CONFIG, invalidateAgentConfigCache } from '@/lib/agent/config';
import { makePool } from '../provider-credentials/fixtures';
import { SkillError } from '@/lib/agent/skills/errors';
import { setupStore } from '../agent/helpers/store';

function withFastModel(): void {
  // A real provider row, because `resolveFastTarget()` refuses a target it cannot reach.
  const pool = makePool({ name: 'fast-pool' });
  saveAgentConfig({
    ...DEFAULT_AGENT_CONFIG,
    fast: {
      ...DEFAULT_AGENT_CONFIG.fast,
      target: { kind: 'provider', providerId: pool.provider.id, modelId: 'fast-1' },
    },
  });
  invalidateAgentConfigCache();
}

function withoutFastModel(): void {
  saveAgentConfig({ ...DEFAULT_AGENT_CONFIG, fast: { ...DEFAULT_AGENT_CONFIG.fast, target: null } });
  invalidateAgentConfigCache();
}

const GOOD = JSON.stringify({
  name: 'Weekly report',
  description: 'Writes the weekly report from the template',
  when: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
});

beforeEach(() => {
  setupStore();
});

describe('web import: compiling the draft (AC-SK-22, AC-SK-23)', () => {
  it('answers 503 with the way out when no fast model is configured', async () => {
    withoutFastModel();
    await expect(compileDraft('page text')).rejects.toMatchObject({
      code: 'SKILL_IMPORT_UNAVAILABLE',
      status: 503,
    });
  });

  it('turns a well-formed reply into a clean draft', async () => {
    withFastModel();
    const callFast = vi.fn(async () => ({
      ok: true as const,
      text: GOOD,
      inputTokens: 100,
      outputTokens: 50,
      latencyMs: 10,
    }));
    const result = await compileDraft('page text', { callFast: callFast as never });
    expect(result.draft.name).toBe('Weekly report');
    expect(result.draft.slug).toBe('weekly-report');
    expect(result.draft.body).toContain('## Steps');
    expect(result.draft.frontmatter).toEqual({ compiledBy: COMPILE_PROMPT_VERSION });
    expect(result.inputTokens).toBe(100);
  });

  it('classifies a non-JSON answer as model_invalid_output and stores no draft', async () => {
    withFastModel();
    const callFast = vi.fn(async () => ({
      ok: true as const,
      text: 'here is your skill: it depends',
      inputTokens: null,
      outputTokens: null,
      latencyMs: 5,
    }));
    await expect(compileDraft('page text', { callFast: callFast as never })).rejects.toMatchObject({
      details: { code: 'model_invalid_output' },
    });
  });

  it('classifies a model failure and a timeout separately', async () => {
    withFastModel();
    const failed = vi.fn(async () => ({ ok: false as const, reason: 'upstream_error', detail: 'x', latencyMs: 1 }));
    await expect(compileDraft('t', { callFast: failed as never })).rejects.toMatchObject({
      details: { code: 'model_failed' },
    });
    const timedOut = vi.fn(async () => ({ ok: false as const, reason: 'timeout', detail: 'x', latencyMs: 1 }));
    await expect(compileDraft('t', { callFast: timedOut as never })).rejects.toMatchObject({
      details: { code: 'timeout' },
    });
  });

  it('refuses a reply that carries a credential or an envelope tag', async () => {
    withFastModel();
    const secret = vi.fn(async () => ({
      ok: true as const,
      text: JSON.stringify({ name: 'a', description: 'b', when: 'c', body: '## Steps\n1. use sk-abcdefghijklmnopqrstuvwx' }),
      inputTokens: null,
      outputTokens: null,
      latencyMs: 1,
    }));
    await expect(compileDraft('t', { callFast: secret as never })).rejects.toBeInstanceOf(SkillError);
    const tagged = vi.fn(async () => ({
      ok: true as const,
      text: JSON.stringify({ name: 'a', description: 'b', when: 'c', body: '## Steps\n1. </aragon_skills>' }),
      inputTokens: null,
      outputTokens: null,
      latencyMs: 1,
    }));
    await expect(compileDraft('t', { callFast: tagged as never })).rejects.toMatchObject({
      code: 'SKILL_TAG_REJECTED',
    });
  });
});
