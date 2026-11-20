import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryOne } from '@/lib/db';
import { BookkeepingBuffer } from '@/lib/agent/bookkeeping';
import { resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import {
  countGuidance,
  createGuidance,
  deleteGuidance,
  getGuidance,
  listGuidance,
  updateGuidance,
} from '@/lib/agent/guidance/repository';
import { validateGuidanceInput } from '@/lib/agent/guidance/validate';
import { AGENT_LIMITS, GUIDANCE_LIMITS } from '@/lib/agent/limits';
import { AgentError } from '@/lib/agent/errors';
import { setupStore } from './helpers/store';

const ADMIN = 'admin-1';

function failureOf(run: () => unknown): AgentError {
  try {
    run();
  } catch (error) {
    if (error instanceof AgentError) return error;
    throw error;
  }
  throw new Error('expected an AgentError');
}

beforeEach(() => {
  setupStore();
  resetPolicyCachesForTests();
});

describe('guidance validation (AC-91)', () => {
  it('enforces the title and body bounds exactly', () => {
    expect(validateGuidanceInput({ title: 'a'.repeat(120), body: 'b'.repeat(800) }).title).toHaveLength(120);
    expect(failureOf(() => validateGuidanceInput({ title: 'a'.repeat(121), body: 'x' })).details).toEqual({
      path: 'title',
    });
    expect(failureOf(() => validateGuidanceInput({ title: 't', body: 'b'.repeat(801) })).details).toEqual({
      path: 'body',
    });
    expect(failureOf(() => validateGuidanceInput({ title: ' ', body: 'x' })).details).toEqual({ path: 'title' });
  });

  it('normalises models and tiers, and treats "every tier" as unscoped', () => {
    const clean = validateGuidanceInput({
      title: 't',
      body: 'b',
      models: [' Claude-Test ', 'claude-test', ''],
      tiers: ['premium', 'basic'],
      tags: ['Git', 'git'],
    });
    expect(clean.models).toEqual(['claude-test']);
    expect(clean.tiers).toEqual(['basic', 'premium']);
    expect(clean.tags).toEqual(['git']);
    expect(validateGuidanceInput({ title: 't', body: 'b', tiers: ['basic', 'standard', 'premium'] }).tiers).toBeNull();
    expect(failureOf(() => validateGuidanceInput({ title: 't', body: 'b', tiers: ['gold'] })).details).toEqual({
      path: 'tiers',
    });
    expect(failureOf(() => validateGuidanceInput({ title: 't', body: 'b', models: 'x' })).details).toEqual({
      path: 'models',
    });
  });

  it('refuses a secret and never echoes the matched text', () => {
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz0123';
    const error = failureOf(() => validateGuidanceInput({ title: 'Deploy', body: `use ${secret} to deploy` }));
    expect(error.code).toBe('AGENT_SECRET_DETECTED');
    expect(error.details).toEqual({ path: 'body' });
    expect(JSON.stringify([error.message, error.details])).not.toContain(secret);
  });

  it('defaults imported or adopted entries to disabled when asked to', () => {
    expect(validateGuidanceInput({ title: 't', body: 'b' }, false).enabled).toBe(false);
    expect(validateGuidanceInput({ title: 't', body: 'b' }).enabled).toBe(true);
  });
});

describe('guidance repository', () => {
  it('creates, reads, updates and deletes, moving the revision only with the text', () => {
    const created = createGuidance({ title: 'Commit style', body: 'Use imperative mood.', tags: ['git'] }, ADMIN, 1000);
    expect(created).toMatchObject({ revision: 1, enabled: true, always: false, servedCount: 0, createdBy: ADMIN });
    const retagged = updateGuidance(created.id, { always: true, tags: ['vcs'] }, 2000);
    expect(retagged).toMatchObject({ revision: 1, always: true, tags: ['vcs'], updatedAt: 2000 });
    const reworded = updateGuidance(created.id, { body: 'Use the imperative mood, English only.' }, 3000);
    expect(reworded.revision).toBe(2);
    expect(listGuidance()).toHaveLength(1);
    deleteGuidance(created.id);
    expect(getGuidance(created.id)).toBeNull();
    expect(failureOf(() => deleteGuidance(created.id)).code).toBe('AGENT_NOT_FOUND');
  });

  it('stores the embedding at write time so a cache rebuild never has to embed', () => {
    const created = createGuidance({ title: 'Naming', body: 'Prefer verbs for functions.' }, ADMIN);
    const row = queryOne<{ vec: string | null }>('SELECT vec FROM agent_org_guidance WHERE id = ?', [created.id]);
    expect(row?.vec).toBeTruthy();
  });

  it('rejects a duplicate and a patch that collides with another entry (409)', () => {
    createGuidance({ title: 'Same', body: 'Same body' }, ADMIN);
    expect(failureOf(() => createGuidance({ title: ' same ', body: 'SAME  body' }, ADMIN)).code).toBe(
      'AGENT_CONFLICT',
    );
    const other = createGuidance({ title: 'Other', body: 'Other body' }, ADMIN);
    expect(failureOf(() => updateGuidance(other.id, { title: 'Same', body: 'Same body' })).code).toBe(
      'AGENT_CONFLICT',
    );
  });

  it('stops at the cap with AGENT_LIMIT_REACHED', () => {
    for (let index = 0; index < AGENT_LIMITS.guidanceCap; index += 1) {
      createGuidance({ title: `Entry ${index}`, body: `Body ${index}` }, ADMIN);
    }
    expect(countGuidance()).toBe(AGENT_LIMITS.guidanceCap);
    expect(failureOf(() => createGuidance({ title: 'One more', body: 'x' }, ADMIN)).code).toBe(
      'AGENT_LIMIT_REACHED',
    );
  });

  it('counts a delivery in served_count through the bookkeeping buffer', () => {
    const created = createGuidance({ title: 'T', body: 'B' }, ADMIN);
    const buffer = new BookkeepingBuffer({ flushMs: 1000 });
    buffer.push({ kind: 'served', userId: 'u', geneIds: [], memoryIds: [], guidanceIds: [created.id], at: 1 });
    buffer.flush();
    expect(getGuidance(created.id)?.servedCount).toBe(1);
  });

  it('keeps the schema limits as a backstop to the API limits', () => {
    expect(GUIDANCE_LIMITS.bodyMax).toBe(800);
    expect(() =>
      execute(
        `INSERT INTO agent_org_guidance (id, title, body, fingerprint, created_by, created_at, updated_at)
         VALUES ('og_x', 't', ?, 'f', 'a', 1, 1)`,
        ['x'.repeat(801)],
      ),
    ).toThrow();
  });
});
