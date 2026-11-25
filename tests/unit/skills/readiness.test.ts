import { describe, expect, it } from 'vitest';
import {
  LIST_ITEM_RE,
  STEPS_HEADING_RE,
  readinessOf,
  stepsOfBody,
  stepsSourceOf,
  whenSourceOf,
} from '@/shared/skills/readiness';
import { renderSkillCards, stepsOf, whenOf } from '@/lib/agent/skills/render';
import { unitsOf } from '@/lib/agent/text';
import { SKILL_LIMITS } from '@/lib/agent/skills/limits';

const LIMITS = { bodyMaxUnits: 1400, compactCardUnits: SKILL_LIMITS.compactCardUnits };

interface SkillLike {
  name: string;
  description: string;
  whenToUse: string;
  body: string;
  tags: string[];
  models: string[] | null;
  tiers: string[] | null;
}

const GOOD: SkillLike = {
  name: 'Report weekly',
  description: 'Writes the weekly report from the template',
  whenToUse: 'the user asks for the weekly report',
  body: '## Steps\n1. read templates/weekly.md\n2. write three sections',
  tags: ['writing'],
  models: null,
  tiers: null,
};

/** The cards of one input, exactly as the envelope would carry them. */
function unitsOfSkill(skill: SkillLike): { full: number; compact: number } {
  const cards = renderSkillCards({
    slug: 'report-weekly',
    name: skill.name,
    version: 1,
    whenToUse: skill.whenToUse,
    description: skill.description,
    body: skill.body,
    more: null,
  });
  return { full: unitsOf(cards.full), compact: unitsOf(cards.compact) };
}

function reportOf(skill: SkillLike, overrides: Partial<typeof LIMITS> = {}) {
  return readinessOf({
    ...skill,
    units: unitsOfSkill(skill),
    ...LIMITS,
    ...overrides,
  });
}

/**
 * The checklist must be the renderer's opinion, not a second one (spec E §4.3, AC-E-14).
 * These are cross-assertions: they call the same exported constants and the same functions.
 */
describe('the readiness checklist shares its rules with the renderer (AC-E-14)', () => {
  it('uses the same step heading and list patterns the renderer imports', () => {
    expect(STEPS_HEADING_RE.test('## Steps')).toBe(true);
    expect(STEPS_HEADING_RE.test('### 步骤')).toBe(true);
    expect(STEPS_HEADING_RE.test('## 流程')).toBe(true);
    expect(STEPS_HEADING_RE.test('## Notes')).toBe(false);
    expect(LIST_ITEM_RE.test('- alpha')).toBe(true);
    expect(LIST_ITEM_RE.test('2) beta')).toBe(true);
    expect(LIST_ITEM_RE.test('plain text')).toBe(false);
  });

  it('agrees with the renderer about where the steps come from', () => {
    const cases: [body: string, source: 'heading' | 'list' | 'prose'][] = [
      ['## Steps\n1. one\n2. two', 'heading'],
      ['- alpha\n- beta', 'list'],
      ['Just one sentence. And another.', 'prose'],
      ['## Notes\nnothing here', 'prose'],
    ];
    for (const [body, source] of cases) {
      expect(stepsSourceOf(body)).toBe(source);
      // The renderer's own scan is the shared one, only clipped per phrase.
      const shared = stepsOfBody(body);
      const rendered = stepsOf(body);
      expect(shared.length).toBeGreaterThan(0);
      expect(rendered).toHaveLength(shared.length);
      rendered.forEach((phrase, index) => {
        expect(phrase.startsWith((shared[index] ?? '').slice(0, 1))).toBe(true);
      });
      if (source === 'prose') expect(rendered).toHaveLength(1);
    }
  });

  it('agrees with the renderer about which "when" the card prints', () => {
    const cases = [
      { whenToUse: 'the user asks for the weekly report', description: 'x' },
      { whenToUse: '   ', description: 'Writes the weekly report from the template' },
      { whenToUse: '', description: '' },
    ];
    for (const entry of cases) {
      const source = whenSourceOf(entry);
      const printed = whenOf({ ...entry, name: 'Report weekly' });
      if (source === 'explicit') expect(printed).toContain('the user asks');
      if (source === 'description') expect(printed).toBe('Writes the weekly report from the template');
      if (source === 'name') expect(printed).toBe('Report weekly');
    }
  });

  it('turns `fits` off exactly when the full card exceeds bodyMaxUnits', () => {
    const units = unitsOfSkill(GOOD);
    const fits = readinessOf({ ...GOOD, units, ...LIMITS });
    expect(fits.checks.find((check) => check.id === 'fits')?.ok).toBe(true);
    const tooBig = readinessOf({ ...GOOD, units, bodyMaxUnits: units.full - 1, compactCardUnits: 320 });
    expect(tooBig.checks.find((check) => check.id === 'fits')?.ok).toBe(false);
    expect(tooBig.level).toBe('weak');
  });

  it('judges the compact card against SKILL_LIMITS.compactCardUnits (AC-E-15)', () => {
    const units = unitsOfSkill(GOOD);
    const tight = readinessOf({
      ...GOOD,
      units,
      bodyMaxUnits: 1400,
      compactCardUnits: units.compact - 1,
    });
    expect(tight.checks.find((check) => check.id === 'compact')?.ok).toBe(false);
    // Advisory on purpose: a compact card can only overflow while the full one fits.
    expect(tight.level).not.toBe('weak');
  });
});

describe('the three levels and the six checks', () => {
  it('calls a well-formed skill ready', () => {
    const report = reportOf(GOOD);
    expect(report.level).toBe('ready');
    expect(report.checks.map((check) => check.id)).toEqual([
      'trigger',
      'steps',
      'fits',
      'tags',
      'scope',
      'compact',
    ]);
    expect(report.checks.every((check) => check.ok)).toBe(true);
    expect(report.steps).toBe(2);
  });

  it('calls a body without steps a weak card and says why', () => {
    const report = reportOf({ ...GOOD, body: 'Write the report the usual way, every Friday.' });
    expect(report.level).toBe('weak');
    const steps = report.checks.find((check) => check.id === 'steps');
    expect(steps?.ok).toBe(false);
    expect(steps?.detail).toContain('1 sentence');
  });

  it('degrades to advisory for a missing trigger, tags or an open scope only', () => {
    expect(reportOf({ ...GOOD, whenToUse: '', description: '', name: 'Report weekly' }).level).toBe(
      'advisory',
    );
    expect(reportOf({ ...GOOD, tags: [] }).level).toBe('advisory');
    const narrowed = reportOf({ ...GOOD, tiers: ['premium'] });
    expect(narrowed.level).toBe('advisory');
    // Narrowing is a legitimate strategy, not a failure of the card.
    expect(narrowed.checks.find((check) => check.id === 'scope')).toMatchObject({
      ok: false,
      detail: 'narrowed',
    });
  });

  it('keeps the trigger check honest about the description fallback', () => {
    const report = reportOf({ ...GOOD, whenToUse: '' });
    expect(report.checks.find((check) => check.id === 'trigger')).toMatchObject({
      ok: true,
      detail: 'description',
    });
  });
});
