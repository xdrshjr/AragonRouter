import { beforeEach, describe, expect, it } from 'vitest';
import { AgentError } from '@/lib/agent/errors';
import {
  countMemoriesByStatus,
  createMemory,
  deleteMemory,
  listMemories,
  purgeMemoryTombstones,
  setMemoryStatus,
  updateMemory,
} from '@/lib/agent/memory/repository';
import { searchMemories } from '@/lib/agent/memory/search';
import { detectMemoryCommand, saveMemoryCommand } from '@/lib/agent/memory/commands';
import { convOf, setupStore } from './helpers/store';

let a = '';
const CTX = { perUserCap: 500 };
const OPTS = { keyId: 'k1', topK: 3 };

beforeEach(() => {
  a = setupStore().a;
});

function code(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof AgentError ? error.code : 'OTHER';
  }
}

describe('memory retrieval (AC-36)', () => {
  it('injects pinned always, auto by relevance, never manual/disabled/pending', () => {
    createMemory(a, { title: 'Package manager', body: 'The user uses pnpm.', load: 'pinned' }, CTX);
    createMemory(a, { title: 'Reply language', body: 'Answer in Chinese when asked about deploy.', load: 'auto' }, CTX);
    createMemory(a, { title: 'Manual deploy note', body: 'deploy deploy deploy', load: 'manual' }, CTX);
    createMemory(a, { title: 'Disabled deploy', body: 'deploy notes', load: 'auto', enabled: false }, CTX);
    createMemory(a, { title: 'Pending deploy', body: 'deploy pending text', load: 'auto' }, { ...CTX, status: 'pending' });
    const result = searchMemories(a, convOf('how do I deploy'), OPTS);
    expect(result.pinned.map((m) => m.title)).toEqual(['Package manager']);
    expect(result.hits.map((h) => h.memory.title)).toEqual(['Reply language']);
  });

  it('keeps at most ten pinned', () => {
    for (let i = 0; i < 10; i += 1) {
      createMemory(a, { title: `Pinned ${i}`, body: `pinned body ${i}`, load: 'pinned' }, CTX);
    }
    expect(code(() => createMemory(a, { title: 'Eleventh', body: 'one more', load: 'pinned' }, CTX))).toBe(
      'AGENT_LIMIT_REACHED',
    );
    expect(searchMemories(a, convOf('anything'), OPTS).pinned).toHaveLength(10);
  });

  it('hides key-scoped memories from other keys', () => {
    createMemory(a, { title: 'Scoped pin', body: 'only for one key', load: 'pinned', scope: { kind: 'key', keyId: 'k1' } }, CTX);
    expect(searchMemories(a, convOf('x'), OPTS).pinned).toHaveLength(1);
    expect(searchMemories(a, convOf('x'), { ...OPTS, keyId: 'k2' }).pinned).toHaveLength(0);
  });
});

describe('memory fingerprint (AC-62)', () => {
  it('stores two memories whose bodies differ after the first 40 chars', () => {
    const head = 'Always run the linter before committing ';
    const r1 = saveMemoryCommand(a, 'k1', `${head}in the frontend package`, CTX);
    const r2 = saveMemoryCommand(a, 'k1', `${head}in the backend package`, CTX);
    expect(r1.status).toBe('saved');
    expect(r2.status).toBe('saved');
    expect(listMemories(a).rows).toHaveLength(2);
  });

  it('collapses the same text submitted with different case and whitespace', () => {
    saveMemoryCommand(a, 'k1', 'Use pnpm, not npm.', CTX);
    const again = saveMemoryCommand(a, 'k1', '  use   PNPM, not NPM  ', CTX);
    expect(again).toMatchObject({ status: 'saved', reused: true });
    expect(listMemories(a).rows).toHaveLength(1);
  });

  it('refuses an edit that collides with another memory', () => {
    createMemory(a, { title: 'First', body: 'alpha text' }, CTX);
    const second = createMemory(a, { title: 'Second', body: 'beta text' }, CTX);
    expect(code(() => updateMemory(a, second.id, { body: 'Alpha Text' }))).toBe('AGENT_CONFLICT');
  });
});

describe('memory repository', () => {
  it('derives a summary and re-derives it on a body edit', () => {
    const note = createMemory(a, { title: 'Style', body: 'Prefer tabs. Never spaces in Go.' }, CTX);
    expect(note.summary).toBe('Prefer tabs.');
    expect(note.summaryDerived).toBe(true);
    expect(updateMemory(a, note.id, { body: 'Use spaces. Always.' }).summary).toBe('Use spaces.');
    expect(updateMemory(a, note.id, { summary: 'Custom' })).toMatchObject({ summary: 'Custom', summaryDerived: false });
  });

  it('moves pending to active or a rejected tombstone and purges it after 30 days', () => {
    const p1 = createMemory(a, { title: 'One', body: 'one body' }, { ...CTX, status: 'pending' });
    const p2 = createMemory(a, { title: 'Two', body: 'two body' }, { ...CTX, status: 'pending' });
    expect(countMemoriesByStatus(a)).toEqual({ active: 0, pending: 2 });
    expect(setMemoryStatus(a, p1.id, 'active').status).toBe('active');
    expect(setMemoryStatus(a, p2.id, 'rejected', { now: 1000 }).status).toBe('rejected');
    expect(code(() => setMemoryStatus(a, p1.id, 'rejected'))).toBe('AGENT_CONFLICT');
    expect(purgeMemoryTombstones(1000 + 31 * 86_400_000)).toBe(1);
  });

  it('refuses secrets and enforces the per-user cap', () => {
    expect(code(() => createMemory(a, { title: 'Key', body: 'token ghp_abcdefghijklmnopqrstuv' }, CTX))).toBe(
      'AGENT_SECRET_DETECTED',
    );
    createMemory(a, { title: 'One', body: 'one' }, { perUserCap: 1 });
    expect(code(() => createMemory(a, { title: 'Two', body: 'two' }, { perUserCap: 1 }))).toBe('AGENT_LIMIT_REACHED');
  });

  it('answers not found for a missing id', () => {
    expect(code(() => deleteMemory(a, 'mem_nope'))).toBe('AGENT_NOT_FOUND');
  });
});

describe('memory commands (AC-37)', () => {
  const stripped = (text: string, tail: 'user_text' | 'tool_result' = 'user_text') =>
    convOf(text, [], { tail });

  it.each([
    ['#remember use pnpm', 'use pnpm'],
    ['#REMEMBER Use pnpm', 'Use pnpm'],
    ['#记住 我用 pnpm', '我用 pnpm'],
    ['  #记住：回答用中文', '回答用中文'],
  ])('detects %s', (input, expected) => {
    expect(detectMemoryCommand(stripped(input))).toBe(expected);
  });

  it('ignores non-commands, an empty command and a tool-result tail', () => {
    expect(detectMemoryCommand(stripped('please #remember this'))).toBeNull();
    expect(detectMemoryCommand(stripped('#remember   '))).toBeNull();
    expect(detectMemoryCommand(stripped('#remember x', 'tool_result'))).toBeNull();
  });

  it('uses the last block rather than the whole message', () => {
    const conv = convOf('<boilerplate> #remember use pnpm', [], { lastBlock: '#remember use pnpm' });
    expect(detectMemoryCommand(conv)).toBe('use pnpm');
  });

  it('saves synchronously, idempotently, and reports a secret instead of saving it', () => {
    const first = saveMemoryCommand(a, 'k1', 'use pnpm', CTX);
    const retry = saveMemoryCommand(a, 'k1', 'use pnpm', CTX);
    expect(first).toMatchObject({ status: 'saved', reused: false });
    expect(retry).toMatchObject({ status: 'saved', reused: true });
    expect(listMemories(a).rows[0]).toMatchObject({ source: 'command', load: 'auto', status: 'active' });
    expect(saveMemoryCommand(a, 'k1', 'password: hunter2hunter2', CTX)).toEqual({ status: 'secret' });
    expect(saveMemoryCommand(a, 'k1', 'cap test', { perUserCap: 1 })).toEqual({ status: 'failed' });
  });
});
