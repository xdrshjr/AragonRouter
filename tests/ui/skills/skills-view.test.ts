import { describe, expect, it } from 'vitest';
import {
  SKILL_ADMIN_TAB_IDS,
  SKILL_TAB_IDS,
  applicableReasons,
  countChars,
  countUnits,
  filterSkills,
  formatUnits,
  frontmatterSummary,
  groupSkillsByStatus,
  highlightSegments,
  importStepOf,
  IMPORT_STEP_COUNT,
  isDirty,
  isImportSettled,
  isLayerOff,
  isValidSkillFilePath,
  isValidSlug,
  parseMarkdownBlocks,
  skillAppliesNow,
  skillMatchesSearch,
  slugify,
  sortSkills,
  splitTagInput,
  summarizeSkills,
} from '@/components/console/skills/skills-view';

function row(patch: Record<string, unknown> = {}) {
  return {
    id: 'sk_1',
    slug: 'report-weekly',
    name: 'Report weekly',
    description: 'Writes the weekly report',
    when: 'the user asks for the weekly report',
    status: 'published' as const,
    source: 'manual' as const,
    scope: 'user' as const,
    enabled: true,
    pinned: false,
    shareState: 'none' as const,
    tags: ['writing'],
    models: null,
    tiers: null,
    version: 1,
    bytes: 120,
    units: { full: 120, compact: 40 },
    files: 0,
    servedCount: 3,
    fetchedCount: 1,
    createdAt: 1,
    updatedAt: 10,
    applicable: { applies: true, reasons: [] },
    ...patch,
  };
}

describe('the console skill view is a pure layer (AC-SK-29)', () => {
  it('filters by status, source bucket and search text', () => {
    const rows = [
      row(),
      row({ id: 'sk_2', slug: 'deck-builder', name: 'Deck builder', status: 'draft', source: 'upload' }),
      row({ id: 'sk_3', slug: 'platform-one', name: 'Platform one', scope: 'platform', shareState: 'none' }),
      row({ id: 'sk_4', slug: 'offered-one', name: 'Offered one', shareState: 'offered' }),
    ];
    expect(filterSkills(rows, { status: 'draft' }).map((entry) => entry.slug)).toEqual(['deck-builder']);
    expect(filterSkills(rows, { status: 'all' })).toHaveLength(4);
    // "mine" is everything the member owns; "platform" the adopted copies; "offered" the queue.
    expect(filterSkills(rows, { source: 'mine' }).map((entry) => entry.slug)).toEqual([
      'report-weekly',
      'deck-builder',
      'offered-one',
    ]);
    expect(filterSkills(rows, { source: 'platform' }).map((entry) => entry.slug)).toEqual(['platform-one']);
    // "offered" is the queue: any row whose offer moved off `none`, however it ended.
    expect(filterSkills(rows, { source: 'offered' }).map((entry) => entry.slug)).toEqual(['offered-one']);
    expect(filterSkills(rows, { q: 'deck' }).map((entry) => entry.slug)).toEqual(['deck-builder']);
    expect(filterSkills(rows, { q: 'WRITING' }).map((entry) => entry.slug)).toHaveLength(4);
  });

  it('sorts by the four documented orders and never mutates the input', () => {
    const rows = [row({ id: 'a', slug: 'b-one', name: 'B one', updatedAt: 5, servedCount: 1 }),
      row({ id: 'b', slug: 'a-two', name: 'A two', updatedAt: 9, servedCount: 7 })];
    const frozen = JSON.stringify(rows);
    expect(sortSkills(rows, 'updated').map((entry) => entry.slug)).toEqual(['a-two', 'b-one']);
    expect(sortSkills(rows, 'name').map((entry) => entry.slug)).toEqual(['a-two', 'b-one']);
    expect(sortSkills(rows, 'served').map((entry) => entry.slug)).toEqual(['a-two', 'b-one']);
    expect(sortSkills(rows, 'status').map((entry) => entry.slug)).toEqual(['a-two', 'b-one']);
    expect(JSON.stringify(rows)).toBe(frozen);
  });

  it('groups by lifecycle order and drops the empty groups', () => {
    const groups = groupSkillsByStatus([
      row({ id: 'x', status: 'archived' }),
      row({ id: 'y', status: 'published' }),
    ]);
    expect(groups.map((group) => group.status)).toEqual(['published', 'archived']);
  });

  it('counts and formats budget units the same way the server does', () => {
    expect(countChars('abc')).toBe(3);
    // A CJK character costs two units, exactly like `unitsOf` in the envelope budget.
    expect(countUnits('中文')).toBe(4);
    expect(countUnits('ab')).toBe(2);
    expect(formatUnits(0)).toBe('0');
    expect(formatUnits(1200)).toContain('1');
  });

  it('summarises the library for the capacity board', () => {
    const summary = summarizeSkills([
      row(),
      row({ id: 'sk_2', status: 'draft', enabled: false }),
      row({ id: 'sk_3', pinned: true, shareState: 'offered' }),
    ]);
    expect(summary.total).toBe(3);
    expect(summary.published).toBe(2);
    expect(summary.draft).toBe(1);
    expect(summary.archived).toBe(0);
    expect(summary.enabled).toBe(2);
    expect(summary.units).toBeGreaterThan(0);
  });

  it('turns applicability into reason codes and one verdict', () => {
    expect(applicableReasons(row())).toEqual([]);
    expect(skillAppliesNow(row())).toBe(true);
    expect(applicableReasons(row({ enabled: false }))).toContain('disabled');
    expect(applicableReasons(row({ status: 'draft' }))).toContain('status');
    expect(applicableReasons(row({ models: ['only-model'] }))).toEqual(['model_scope']);
    expect(skillAppliesNow(row({ models: ['only-model'] }))).toBe(true);
    const noVerdict = { ...row({ enabled: false }) } as Record<string, unknown>;
    delete noVerdict.applicable;
    expect(skillAppliesNow(noVerdict as never)).toBe(false);
    const off = row({
      applicable: { applies: false, reasons: [{ code: 'master_off', label: 'off' }] },
    });
    expect(isLayerOff([off])).toBe(true);
    expect(isLayerOff([row()])).toBe(false);
  });

  it('detects a dirty draft, derives slugs and validates the two white lists', () => {
    const current = {
      slug: 'a',
      name: 'A',
      description: '',
      whenToUse: '',
      body: 'x',
      tags: [] as string[],
    };
    expect(isDirty(current, { ...current })).toBe(false);
    expect(isDirty(current, { ...current, body: 'y' })).toBe(true);
    expect(isDirty(current, { ...current, slug: 'b' })).toBe(true);
    expect(slugify('Weekly Report (v2)!')).toBe('weekly-report-v2');
    expect(isValidSlug('report-weekly')).toBe(true);
    expect(isValidSlug('a')).toBe(false);
    expect(isValidSlug('Bad_Slug')).toBe(false);
    expect(isValidSkillFilePath('references/a.md')).toBe(true);
    expect(isValidSkillFilePath('../etc/passwd')).toBe(false);
    expect(isValidSkillFilePath('notes/a.md')).toBe(false);
    expect(splitTagInput(' writing, report ,, ')).toEqual(['writing', 'report']);
  });

  it('highlights a search hit and parses the preview markdown', () => {
    const segments = highlightSegments('Report weekly', 'week');
    expect(segments.filter((segment) => segment.match).map((segment) => segment.text)).toEqual(['week']);
    expect(highlightSegments('Report', 'zzz').every((segment) => !segment.match)).toBe(true);
    const blocks = parseMarkdownBlocks('## Steps\n1. one\n2. two\n\ntext');
    expect(blocks.map((block) => block.kind)).toContain('heading');
    expect(blocks.some((block) => block.kind === 'list')).toBe(true);
    expect(frontmatterSummary({ name: 'A', nested: { version: 2 } })).toEqual([
      { key: 'name', value: 'A' },
      { key: 'nested.version', value: '2' },
    ]);
  });

  it('maps a job status onto the import step bar', () => {
    expect(importStepOf('queued')).toBe(0);
    expect(importStepOf('fetching')).toBe(1);
    expect(importStepOf('compiling')).toBe(2);
    expect(importStepOf('succeeded')).toBe(IMPORT_STEP_COUNT);
    // A finished-badly job highlights no step: the bar renders the reason instead.
    expect(importStepOf('failed')).toBe(-1);
    expect(importStepOf('cancelled')).toBe(-1);
    expect(isImportSettled('running')).toBe(false);
    expect(isImportSettled('failed')).toBe(true);
    expect(isImportSettled('succeeded')).toBe(true);
  });

  it('keeps the two tab lists stable', () => {
    expect(SKILL_TAB_IDS).toEqual(['overview', 'content', 'files', 'versions', 'scope', 'stats']);
    expect(SKILL_ADMIN_TAB_IDS).toEqual(['library', 'offers', 'settings', 'dryRun', 'stats']);
  });

  it('matches a search against the slug as well as the copy', () => {
    expect(skillMatchesSearch(row(), 'report-weekly')).toBe(true);
    expect(skillMatchesSearch(row(), undefined)).toBe(true);
    expect(skillMatchesSearch(row(), '')).toBe(true);
    expect(skillMatchesSearch(row(), 'nothing-like-this')).toBe(false);
  });
});
