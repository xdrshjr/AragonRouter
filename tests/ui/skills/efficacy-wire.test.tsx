import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  readAdminSkillDetail,
  readFeedbackOutcome,
  readSettings,
  readSkill,
  readStats,
} from '@/components/console/api/skills-shapes';
import { readinessOf } from '@/shared/skills/readiness';

const ROW = {
  id: 'sk_1',
  scope: 'platform',
  slug: 'report-weekly',
  name: 'Report weekly',
  status: 'published',
  enabled: true,
  units: { full: 412, compact: 96 },
  readiness: {
    level: 'weak',
    checks: [{ id: 'steps', ok: false, detail: '1 sentence, 40 chars' }],
  },
  feedback: { helped: 3, misleading: 1 },
  flagged: true,
};

/**
 * The efficacy round as the console reads it: new fields, old payloads still usable.
 * There is no renderer harness in this repository, so the wire readers are where a field is
 * proven to arrive (the same technique the previous two rounds use).
 */
describe('the efficacy fields arrive intact (AC-E-20/21)', () => {
  it('reads the feedback counts, the flag and the readiness report', () => {
    const skill = readSkill(ROW);
    expect(skill.feedback).toEqual({ helped: 3, misleading: 1 });
    expect(skill.flagged).toBe(true);
    expect(skill.readiness.level).toBe('weak');
    expect(skill.readiness.checks[0]).toEqual({
      id: 'steps',
      ok: false,
      detail: '1 sentence, 40 chars',
    });
  });

  it('degrades an older payload without inventing a verdict', () => {
    const skill = readSkill({ id: 'sk_2' });
    expect(skill.feedback).toEqual({ helped: 0, misleading: 0 });
    expect(skill.flagged).toBe(false);
    // No report sent: the level falls back to the middle of the scale, not to "ready".
    expect(skill.readiness).toMatchObject({ level: 'advisory', checks: [] });
  });

  it('reads the origin of a promoted skill, and null for a hand-written one', () => {
    const detail = {
      ...ROW,
      body: '## Steps',
      frontmatter: {},
      sourceUrl: null,
      filesIndex: [],
      revisions: [],
      shares: [],
    };
    const promoted = readAdminSkillDetail({
      ...detail,
      origin: { geneId: 'gen_1', geneName: 'Refund handling', geneRevision: 2 },
    });
    expect(promoted.origin).toEqual({ geneId: 'gen_1', geneName: 'Refund handling', geneRevision: 2 });
    expect(readAdminSkillDetail(detail).origin).toBeNull();
  });

  it('reads the two outcome columns and the per-skill table', () => {
    const stats = readStats({
      days: [{ day: '2026-05-20', skillId: 'sk_1', hints: 4, fetched: 1, dropped: 0, escalated: 2, continued: 1 }],
      totals: { hints: 4, fetched: 1, dropped: 0, escalated: 2, continued: 1 },
      bySkill: [
        {
          skillId: 'sk_1',
          slug: 'report-weekly',
          name: 'Report weekly',
          status: 'published',
          hints: 4,
          fetched: 1,
          dropped: 0,
          escalated: 2,
          continued: 1,
          helped: 3,
          misleading: 1,
          flagged: true,
        },
      ],
      truncated: true,
      top: [],
    });
    expect(stats.days[0]).toMatchObject({ escalated: 2, continued: 1 });
    expect(stats.totals).toMatchObject({ escalated: 2, continued: 1 });
    expect(stats.bySkill[0]).toMatchObject({ helped: 3, flagged: true, status: 'published' });
    expect(stats.truncated).toBe(true);
  });

  it('degrades a stats payload from before this round to zeroes, not to undefined', () => {
    const stats = readStats({ days: [], totals: {}, top: [] });
    expect(stats.totals).toEqual({ hints: 0, fetched: 0, dropped: 0, escalated: 0, continued: 0 });
    expect(stats.bySkill).toEqual([]);
    expect(stats.truncated).toBe(false);
  });

  it('reads the autoFlag switch off a settings payload, defaulting to off', () => {
    expect(readSettings({ config: { autoFlag: true } }).config.autoFlag).toBe(true);
    expect(readSettings({ config: {} }).config.autoFlag).toBe(false);
  });

  it('reads a feedback write answer', () => {
    expect(readFeedbackOutcome({ helped: 2, misleading: 1, flagged: true, pinCleared: false })).toEqual({
      helped: 2,
      misleading: 1,
      flagged: true,
      pinCleared: false,
    });
    expect(readFeedbackOutcome({})).toEqual({
      helped: 0,
      misleading: 0,
      flagged: false,
      pinCleared: false,
    });
  });
});

/**
 * The tab, the checklist and the buttons exist and are wired (source scan): the four
 * components have no DOM harness here, so what is provable is their structure and the fact
 * that no panel renders a figure it cannot compute.
 */
describe('the efficacy surfaces are wired (AC-E-21)', () => {
  const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

  it('mounts the tab in the administrator panel and lets a row open the drawer', () => {
    const panel = read('src/components/console/skills/SkillsAdminPanel.tsx');
    expect(panel).toContain("tab === 'efficacy' ? (");
    expect(panel).toContain('<SkillsEfficacyTab');
    // A click on a row lands in the library drawer, on the section the table asked for (§8.2).
    expect(panel).toContain('onOpenSkill={');
    expect(panel).toContain("setOpenRequest({ skillId, tab: 'efficacy'");
    expect(panel).toContain('openRequest={openRequest}');

    const library = read('src/components/console/skills/LibraryTab.tsx');
    expect(library).toContain('openRequest.tab');
    expect(library).toContain('setOpenId(openRequest.skillId)');
    // …and the drawer honours the requested section instead of always starting at the overview.
    expect(library).toContain('tab={drawerTab}');

    const tab = read('src/components/console/skills/SkillsEfficacyTab.tsx');
    expect(tab).toContain("t('skill.efficacy.openSkill'");
    expect(tab).toContain('onOpenSkill?.(row.skillId)');
  });

  it('mounts the efficacy tab, the buttons and the checklist in the drawer', () => {
    const drawer = read('src/components/console/skills/SkillDrawer.tsx');
    expect(drawer).toContain("tab === 'efficacy'");
    expect(drawer).toContain('<SkillFeedbackButtons');
    expect(drawer).toContain('<ReadinessChecklist');
    // The flag's manual exit lives next to the banner that explains it.
    expect(drawer).toContain('clearMySkillFlag(');
    expect(drawer).toContain('clearAdminSkillFlag(');
  });

  it('never prints a percentage the sample cannot support', () => {
    const tab = read('src/components/console/skills/SkillsEfficacyTab.tsx');
    // One formatter, one dash: a null ratio is `—`, never `0%`.
    expect(tab).toContain("value === null ? '—' : `${value}%`");
    expect(tab).toContain('selfSufficiencyOf(');
    expect(tab).toContain("t('skill.stats.sampleTooSmall'");
  });

  it('renders the checklist from a report it never computes itself', () => {
    const checklist = read('src/components/console/skills/ReadinessChecklist.tsx');
    expect(checklist).toContain('readinessCheckLabel');
    expect(checklist).not.toContain('readinessOf(');
    // The machine detail is a tooltip, not a visible sentence: `heading, 3` is English by design
    // and must never be the only reason a Chinese reader sees (spec E §4.3.1).
    expect(checklist).toContain('title={check.detail}');
    expect(checklist).not.toContain('{check.detail}</span>');
    // …while the editor path uses the shared module directly.
    expect(typeof readinessOf).toBe('function');
  });

  it('shows the two row signals in the library list', () => {
    const list = read('src/components/console/skills/SkillList.tsx');
    expect(list).toContain('READINESS_LEVEL_KEYS[skill.readiness.level]');
    expect(list).toContain('skill.flagged');
  });

  it('offers the promotion on a published skill gene', () => {
    const drawer = read('src/components/console/agent/GeneDrawer.tsx');
    expect(drawer).toContain("gene.status === 'published' && gene.type === 'skill'");
    expect(drawer).toContain('promoteGeneToSkill(');
  });
});
