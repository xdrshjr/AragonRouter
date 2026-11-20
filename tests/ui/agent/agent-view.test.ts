/**
 * Pure helpers of the member page: banner precedence, optimistic prefs, the version diff,
 * the preview envelope split, the day grouping and the log badge parser.
 */

import { describe, expect, it } from 'vitest';
import {
  applyPrefsPatch,
  detailCount,
  diffLines,
  groupRunsByDay,
  hasDifference,
  hasSkillSections,
  parseAgentApplied,
  parseTags,
  quickMemoryTitle,
  resolveStatusBanner,
  runAdvice,
  selectionKey,
  splitPreviewBlock,
  toggleSelection,
} from '@/components/console/agent/agent-view';
import { overviewFixture as overview, prefsFixture, runFixture as run } from './support/fixtures';

describe('the status banner', () => {
  it('is absent when everything is available', () => {
    expect(resolveStatusBanner(prefsFixture(), overview())).toBeNull();
  });

  it('shows exactly one banner, by precedence', () => {
    const everythingWrong = prefsFixture({ layerOn: false, masterOn: false, disabledByAdmin: true });
    expect(resolveStatusBanner(everythingWrong, overview({ enabledModels: [] }))).toBe('layerOff');
    const masterOff = prefsFixture({ masterOn: false, disabledByAdmin: true });
    expect(resolveStatusBanner(masterOff, overview({ enabledModels: [] }))).toBe('masterOff');
    const disabled = prefsFixture({ disabledByAdmin: true });
    expect(resolveStatusBanner(disabled, overview({ enabledModels: [] }))).toBe('disabled');
    expect(resolveStatusBanner(prefsFixture(), overview({ enabledModels: [] }))).toBe('noModels');
  });

  it('does not claim "no models" before the overview has loaded', () => {
    expect(resolveStatusBanner(prefsFixture(), null)).toBeNull();
  });
});

describe('optimistic preferences', () => {
  it('applies a switch without touching the rest', () => {
    const next = applyPrefsPatch(prefsFixture(), { reflection: false });
    expect(next.reflection).toBe(false);
    expect(next.geneUse).toBe(true);
    expect(next.onboarded).toBe(false);
  });

  it('marks the member onboarded once a learning mode or onboard is written', () => {
    expect(applyPrefsPatch(prefsFixture(), { geneLearning: 'auto' }).onboarded).toBe(true);
    expect(applyPrefsPatch(prefsFixture(), { onboard: true }).onboarded).toBe(true);
    expect(applyPrefsPatch(prefsFixture(), { geneLearning: 'auto' }).effective.geneLearning).toBe('auto');
  });

  it('returns a new object so the previous value can be restored on failure', () => {
    const before = prefsFixture();
    const after = applyPrefsPatch(before, { enabled: false });
    expect(after).not.toBe(before);
    expect(before.enabled).toBe(true);
  });
});

describe('text fields', () => {
  it('normalises tags: lowercase, unique, no blanks', () => {
    expect(parseTags('Git, git ,, PNPM\nnode')).toEqual(['git', 'pnpm', 'node']);
  });

  it('titles a quick note with its first line, at most 40 characters', () => {
    expect(quickMemoryTitle('  I use pnpm\nnever npm')).toBe('I use pnpm');
    expect(quickMemoryTitle('x'.repeat(80))).toHaveLength(40);
  });

  it('requires both skill headings', () => {
    expect(hasSkillSections('Steps:\n1. a\n\nDone when:\n- b')).toBe(true);
    expect(hasSkillSections('Steps:\n1. a')).toBe(false);
  });
});

describe('the version diff', () => {
  it('marks removed and added lines and keeps the rest', () => {
    const lines = diffLines('a\nb\nc', 'a\nc\nd');
    expect(lines.map((line) => `${line.kind}:${line.text}`)).toEqual([
      'same:a',
      'remove:b',
      'same:c',
      'add:d',
    ]);
    expect(hasDifference(lines)).toBe(true);
  });

  it('reports identical text as no difference', () => {
    expect(hasDifference(diffLines('same\ntext', 'same\ntext'))).toBe(false);
  });
});

describe('the preview envelope', () => {
  const block = [
    '<aragon_agent v="v1">',
    'Advisory notes.',
    '<memory>',
    '- [mem_1] Use pnpm',
    '</memory>',
    '<gene_context>',
    '[gn_1] knowledge - Commit style',
    '</gene_context>',
    '<agent_review turn="6" model="fast">Fix the failing test first.</agent_review>',
    '</aragon_agent>',
  ].join('\n');

  it('labels memories, genes and review separately', () => {
    const segments = splitPreviewBlock(block);
    const kinds = segments.map((segment) => segment.kind);
    expect(kinds).toContain('memory');
    expect(kinds).toContain('genes');
    expect(kinds).toContain('review');
    expect(segments.find((segment) => segment.kind === 'review')?.text).toBe('Fix the failing test first.');
  });

  it('keeps text outside a known section as "other"', () => {
    expect(splitPreviewBlock('plain text')).toEqual([{ kind: 'other', text: 'plain text' }]);
  });
});

describe('activity helpers', () => {
  it('groups newest-first rows by local day with relative labels', () => {
    const now = new Date(2026, 10, 20, 15, 0, 0).getTime();
    const rows = [
      run({ id: 'a', at: new Date(2026, 10, 20, 14, 3).getTime() }),
      run({ id: 'b', at: new Date(2026, 10, 20, 9, 0).getTime() }),
      run({ id: 'c', at: new Date(2026, 10, 19, 22, 0).getTime() }),
      run({ id: 'd', at: new Date(2026, 10, 1, 8, 0).getTime() }),
    ];
    const groups = groupRunsByDay(rows, now);
    expect(groups.map((group) => group.relative)).toEqual(['today', 'yesterday', null]);
    expect(groups[0]?.runs.map((entry) => entry.id)).toEqual(['a', 'b']);
  });

  it('counts array-shaped and numeric detail fields, tolerating drift', () => {
    expect(detailCount({ genes: [1, 2, 3] }, 'genes')).toBe(3);
    expect(detailCount({ created: 2 }, 'created', 'proposals')).toBe(2);
    expect(detailCount({}, 'genes')).toBe(0);
  });

  it('exposes the advice of a reflection row only', () => {
    const advice = run({ kind: 'reflection', status: 'advice', detail: { advice: 'Fix it.' } });
    expect(runAdvice(advice)).toBe('Fix it.');
    expect(runAdvice(run({ kind: 'reflection', status: 'ok', detail: { advice: 'x' } }))).toBeNull();
  });
});

describe('selection and the log badge code', () => {
  it('toggles without mutating the previous set', () => {
    const first = new Set<string>();
    const second = toggleSelection(first, selectionKey('gene', 'gn_1'));
    expect(first.size).toBe(0);
    expect(second.has('gene:gn_1')).toBe(true);
    expect(toggleSelection(second, 'gene:gn_1').size).toBe(0);
  });

  it('parses r1g2m3 and refuses nonsense', () => {
    expect(parseAgentApplied('r1g2m3')).toEqual({ reflection: 1, gene: 2, memory: 3, guidance: 0 });
    expect(parseAgentApplied('g4')).toEqual({ reflection: 0, gene: 4, memory: 0, guidance: 0 });
    expect(parseAgentApplied('???')).toBeNull();
    expect(parseAgentApplied(null)).toBeNull();
  });

  it('reads the guidance segment, alone and mixed, and skips unknown segments (AC-105)', () => {
    expect(parseAgentApplied('o2')).toEqual({ reflection: 0, gene: 0, memory: 0, guidance: 2 });
    expect(parseAgentApplied('r1o2g3m1')).toEqual({ reflection: 1, gene: 3, memory: 1, guidance: 2 });
    expect(parseAgentApplied('r1x9g2')).toEqual({ reflection: 1, gene: 2, memory: 0, guidance: 0 });
    expect(parseAgentApplied('x9')).toBeNull();
  });
});
