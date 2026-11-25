import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  readAdminSkillList,
  readDryRun,
  readFileList,
  readImportJob,
  readMintedShare,
  readOfferList,
  readSettings,
  readShareList,
  readSkill,
  readSkillDetail,
  readSkillList,
  readStats,
  readUploadResult,
} from '@/components/console/api/skills-shapes';
import { ApiError } from '@/components/console/api/transport';

const ROW = {
  id: 'sk_7fa1a2b3',
  scope: 'user',
  ownerUserId: 'user-1',
  slug: 'report-weekly',
  name: 'Report weekly',
  description: 'Writes the weekly report',
  when: 'the user asks for the weekly report',
  status: 'published',
  enabled: true,
  pinned: false,
  shareState: 'none',
  source: 'manual',
  license: null,
  tags: ['writing'],
  models: null,
  tiers: null,
  version: 3,
  bytes: 412,
  units: { full: 412, compact: 96 },
  files: 1,
  servedCount: 12,
  fetchedCount: 3,
  createdAt: 1,
  updatedAt: 2,
  publishedAt: 2,
  archivedAt: null,
  applicable: { applies: true, reasons: [], models: null, tiers: null },
};

const PROTOCOL_FAULTS: readonly [string, () => unknown][] = [
  ['a row without an id', () => readSkill({ ...ROW, id: undefined })],
  ['a list that is not an array', () => readSkillList({ data: [] })],
  ['an administrator list that is not an array', () => readAdminSkillList('nope')],
  ['a file list that is not an array', () => readFileList(7)],
  ['a share list that is not an array', () => readShareList(null)],
  ['an offer list that is not an array', () => readOfferList(undefined)],
  ['a minted share without a token', () => readMintedShare({ share: { id: 'x' } })],
  ['a detail without an id', () => readSkillDetail({ ...ROW, id: '' })],
  ['a dry run without picks', () => readDryRun({ excluded: [] })],
  ['an upload result without a name', () => readUploadResult({ draft: { slug: 'a' }, warnings: [] })],
];

/**
 * The five increments of the hardening round, read off the wire (R2 §6.2).
 *
 * The console has no renderer harness (no Testing Library, no jsdom), so what a component can
 * rely on is proven where this repository always proves it: the readers that turn a payload
 * into the shape a panel renders.
 */
describe('the hardening round adds fields without breaking old payloads (AC-R2-09/23/25)', () => {
  const DETAIL = {
    ...ROW,
    body: '## Steps',
    frontmatter: {},
    sourceUrl: null,
    filesIndex: [],
    revisions: [],
    shares: [],
  };

  it('reads the review note and its timestamp', () => {
    const detail = readSkillDetail({ ...DETAIL, reviewNote: 'Too close to the internal runbook', reviewedAt: 1_700_000_000_000 });
    expect(detail.reviewNote).toBe('Too close to the internal runbook');
    expect(detail.reviewedAt).toBe(1_700_000_000_000);
  });

  it('degrades a detail without a review to nulls, not to undefined', () => {
    const detail = readSkillDetail(DETAIL);
    expect(detail.reviewNote).toBeNull();
    expect(detail.reviewedAt).toBeNull();
  });

  it('reads the applied skill id of an import job', () => {
    const job = readImportJob({ id: 'skimp_1', status: 'succeeded', appliedSkillId: 'sk_42' });
    expect(job.appliedSkillId).toBe('sk_42');
    expect(readImportJob({ id: 'skimp_2', status: 'queued' }).appliedSkillId).toBeNull();
  });

  it('reads the dropped series and the skip counters', () => {
    const stats = readStats({
      days: [{ day: '2026-01-01', skillId: 'sk_1', hints: 2, fetched: 1, dropped: 3 }],
      totals: { hints: 2, fetched: 1, dropped: 3 },
      top: [],
      bySkip: [{ reason: 'skill_master_off', count: 4 }],
    });
    expect(stats.days[0]?.dropped).toBe(3);
    expect(stats.totals.dropped).toBe(3);
    expect(stats.bySkip).toEqual([{ reason: 'skill_master_off', count: 4 }]);
  });

  it('reads the archive budgets and the orphan count off the settings payload', () => {
    const settings = readSettings({
      caps: {
        skills: 3,
        skillsCap: 100,
        platform: 5,
        platformCap: 300,
        archived: 2,
        archivedCap: 30,
        platformArchived: 4,
        platformArchivedCap: 90,
        pinned: 1,
        pinnedCap: 3,
        orphans: 0,
        bytes: 4096,
      },
    });
    expect(settings.caps).toMatchObject({
      archived: 2,
      archivedCap: 30,
      platformArchived: 4,
      platformArchivedCap: 90,
      orphans: 0,
    });
  });

  it('keeps an older payload readable: missing increments degrade to zero/null', () => {
    const settings = readSettings({ caps: { skills: 1 } });
    expect(settings.caps.archived).toBe(0);
    expect(settings.caps.orphans).toBe(0);
    const stats = readStats({ days: [], totals: {}, top: [] });
    expect(stats.totals.dropped).toBe(0);
    expect(stats.bySkip).toEqual([]);
  });
});

/**
 * AC-R2-01/02/03 - the composition rules, pinned where this repository can pin them.
 *
 * There is no renderer harness in this project (no Testing Library, no jsdom), so the proof is
 * a source scan: it cannot prove the pixels, and it does prove exactly the two things that
 * were broken - the empty-body fallback and the always-enabled archived edit button.
 */
describe('the editor and the row buttons (AC-R2-01/02/03)', () => {
  const workbench = readFileSync(
    join(process.cwd(), 'src/components/console/skills/SkillsWorkbench.tsx'),
    'utf8',
  );
  const library = readFileSync(join(process.cwd(), 'src/components/console/skills/LibraryTab.tsx'), 'utf8');
  const rowActions = readFileSync(
    join(process.cwd(), 'src/components/console/skills/SkillRowActions.tsx'),
    'utf8',
  );
  const dialog = readFileSync(
    join(process.cwd(), 'src/components/console/skills/SkillEditorDialog.tsx'),
    'utf8',
  );

  it('never feeds the editor an empty body again', () => {
    // `body: skill.body ?? ''` was the hiding place of the dead edit button: the list DTO has no
    // body, so the fallback was always taken and always PATCHed back.
    expect(workbench).not.toContain("skill.body ?? ''");
    expect(library).not.toContain("skill.body ?? ''");
    expect(workbench).toContain('await getMySkill(');
    expect(library).toContain('await getAdminSkill(');
  });

  it('disables the edit button of an archived row and says why', () => {
    expect(rowActions).toContain("const archived = skill.status === 'archived';");
    expect(rowActions).toContain("title={archived ? t('skill.action.editArchived') : t('skill.action.edit')}");
    expect(rowActions).toContain('disabled={busy || archived}');
  });

  it('gates the save button on a non-empty body, as the server does', () => {
    expect(dialog).toContain("form.body.trim().length > 0");
  });

  it('wires the pin button through the only mount point of the row actions', () => {
    const list = readFileSync(join(process.cwd(), 'src/components/console/skills/SkillList.tsx'), 'utf8');
    // Two mount sites (table + cards): both must forward `onPin`, or the button never renders.
    expect(list.match(/onPin=\{actions\.onPin\}/g)).toHaveLength(2);
    expect(workbench).toContain('setMySkillPinned(');
    expect(library).toContain('setAdminSkillPinned(');
  });
});

describe('the skill wire readers (AC-SK-29)', () => {
  it('reads a well-formed row and keeps every field', () => {
    const row = readSkill(ROW);
    expect(row.slug).toBe('report-weekly');
    expect(row.units).toEqual({ full: 412, compact: 96 });
    expect(row.applicable.applies).toBe(true);
    expect(row.version).toBe(3);
  });

  it('degrades a missing non-identity field instead of blanking the page', () => {
    // Settings, statistics and an import job may lose a field without hiding the page: only an
    // identity - and the two things that cannot be recovered (a minted token, an upload's
    // name) - is a protocol fault.
    expect(readSettings({ caps: {} }).config.enabled).toBe(false);
    expect(readStats({}).days).toEqual([]);
    expect(readImportJob({ id: 'skimp_1', status: 'queued' }).status).toBe('queued');
    expect(readOfferList([])).toEqual([]);
    expect(readFileList([])).toEqual([]);
    expect(readShareList([])).toEqual([]);
  });

  it('degrades a missing optional field instead of blanking the page', () => {
    const row = readSkill({ id: 'sk_1', name: 'Only the basics' });
    expect(row.status).toBe('draft');
    expect(row.enabled).toBe(true);
    expect(row.shareState).toBe('none');
    expect(row.source).toBe('manual');
    expect(row.version).toBe(1);
    expect(row.tags).toEqual([]);
    expect(row.models).toBeNull();
  });

  it.each(PROTOCOL_FAULTS)('refuses %s as an ApiError', (_label, read) => {
    expect(read).toThrow(ApiError);
  });
});
