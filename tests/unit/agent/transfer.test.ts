import { beforeEach, describe, expect, it } from 'vitest';
import { AgentError } from '@/lib/agent/errors';
import { createMemory, eraseMemories, listMemories } from '@/lib/agent/memory/repository';
import {
  exportMemoriesJson,
  exportMemoriesMarkdown,
  importMemories,
} from '@/lib/agent/memory/transfer';
import { setupStore } from './helpers/store';

let a = '';
const CTX = { perUserCap: 500 };

beforeEach(() => {
  a = setupStore().a;
});

function seed(): void {
  createMemory(a, { title: 'Package manager', body: 'The user uses pnpm.\n\n## not a heading', load: 'pinned', tags: ['js', 'tools'] }, CTX);
  createMemory(a, { title: 'Language', summary: 'Reply language', body: 'Answer in Chinese.', load: 'auto', enabled: false }, CTX);
  createMemory(a, { title: 'Backslash', body: '\\## escaped start\n# top level', load: 'manual' }, CTX);
}

function snapshot(): unknown {
  return listMemories(a, { limit: 100 }).rows
    .map((m) => ({ t: m.title, s: m.summaryDerived ? '' : m.summary, b: m.body, g: m.tags, l: m.load, e: m.enabled }))
    .sort((x, y) => x.t.localeCompare(y.t));
}

describe('memory import/export (AC-38)', () => {
  it.each(['json', 'markdown'] as const)('round-trips %s without loss', (format) => {
    seed();
    const before = snapshot();
    const content = format === 'json' ? exportMemoriesJson(a) : exportMemoriesMarkdown(a);
    eraseMemories(a);
    const result = importMemories(a, { format, content }, CTX);
    expect(result).toEqual({ created: 3, skipped: 0, errors: [] });
    expect(snapshot()).toEqual(before);
  });

  it('skips duplicates and reports bad rows by index', () => {
    seed();
    const content = JSON.stringify({
      memories: [
        { title: 'Package manager', body: 'The user uses pnpm.\n\n## not a heading' },
        { title: '', body: 'no title' },
        { title: 'Secret', body: 'api_key = abcdef123456' },
        { title: 'Fine', body: 'a good note' },
      ],
    });
    const result = importMemories(a, { format: 'json', content }, CTX);
    expect(result.created).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.errors).toEqual([
      { index: 1, code: 'AGENT_VALIDATION' },
      { index: 2, code: 'AGENT_SECRET_DETECTED' },
    ]);
  });

  it('rejects more than 200 notes, more than 1 MiB and malformed JSON', () => {
    const many = JSON.stringify({ memories: Array.from({ length: 201 }, (_, i) => ({ title: `t${i}`, body: `b${i}` })) });
    const big = JSON.stringify({ memories: [{ title: 'x', body: 'y'.repeat(1024 * 1024) }] });
    for (const content of [many, big, '{nope']) {
      try {
        importMemories(a, { format: 'json', content }, CTX);
        expect.unreachable();
      } catch (error) {
        expect((error as AgentError).code).toBe('AGENT_VALIDATION');
      }
    }
  });

  it('exports only active and pending rows', () => {
    seed();
    expect(JSON.parse(exportMemoriesJson(a)).memories).toHaveLength(3);
  });
});
