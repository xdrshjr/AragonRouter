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
