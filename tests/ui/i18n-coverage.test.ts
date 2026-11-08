/**
 * The copy guards (AC-12, AC-13, AC-14).
 *
 * Three rules, and each exists because a weaker version of it would silently pass:
 *
 *  1. **No Han characters outside the dictionary.** `src/components/**`, `src/app/**` and
 *     `app/globals.css` may not contain CJK at all - the copy lives in
 *     `src/i18n/messages/zh-CN/**` and is injected by key. (The pre-existing
 *     `pages.test.ts` guard enforces the same rule from the other direction.)
 *  2. **English copy only in registered files.** A string literal in a copy position
 *     (`aria-label`, `title`, `placeholder`, `label`, `hint`, `loadingLabel`, `alt`, the
 *     matching object properties, or a JSX text node) must be translated unless its file is
 *     listed below. An entry that no longer has any debt fails the test, so the register
 *     can only shrink.
 *  3. **No dead copy.** Every dictionary key must be referenced from `src/**` at least
 *     once, so a rename cannot leave a translation stranded.
 *
 * The scanner is self-checked (last block): a rule that cannot see
 * `aria-label="Open navigation"` or a bare JSX sentence is not a guard at all.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { en } from '@/i18n/messages/en';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));

/** Every `.ts`/`.tsx` file under a source directory (recursive). */
function sourceFiles(relativeDir: string): string[] {
  const root = join(SRC, relativeDir);
  const files: string[] = [];
  for (const entry of readdirSync(root)) {
    const full = join(root, entry);
    if (statSync(full).isDirectory()) {
      files.push(...sourceFiles(`${relativeDir}/${entry}`));
    } else if (/\.tsx?$/.test(entry)) {
      files.push(`${relativeDir}/${entry}`);
    }
  }
  return files;
}

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

/** The register stores `src/...` paths (they read like the tree); `read` wants them relative. */
function readRegistered(file: string): string {
  return read(file.startsWith('src/') ? file.slice('src/'.length) : file);
}

/** Two words of two letters or more: the width at which a literal becomes copy. */
const SENTENCE = /[A-Za-z]{2,}\s+[A-Za-z]{2,}/;
/** One quoted literal of 4+ characters, in any of the three quote styles `src` uses. */
const QUOTED = '("[^"]{4,}"|\'[^\']{4,}\'|`[^`]{4,}`)';
/** `aria-label="Open navigation"` - the single-quote-only version missed every attribute. */
const COPY_ATTR = new RegExp(
  '\\b(aria-label|title|placeholder|label|hint|loadingLabel|alt)=' + QUOTED,
  'g',
);
/** `label={'...'}` and `title={`...`}`: the JSX braces hid every one of those. */
const COPY_CALL = new RegExp(
  '\\b(aria-label|title|placeholder|label|hint|loadingLabel)=\\{\\s*'
    + '([\'"`])([^\'"`]{4,})\\2\\s*\\}',
  'g',
);
/** `label: 'Members can sign in but cannot use the console.'` in a spec object. */
const COPY_PROP = new RegExp(
  '^\\s*(label|title|description|hint|loadingLabel):\\s*' + QUOTED + ',?\\s*$',
  'gm',
);
/** JSX text: `>Sign in to open your pages.<`. */
const JSX_TEXT = />\s*([A-Za-z][^<>{};\n]{4,})\s*</g;

/** Every untranslated string literal in a copy position, for one source text. */
function copyHits(source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(COPY_ATTR)) {
    const value = (match[2] ?? '').slice(1, -1);
    if (SENTENCE.test(value)) hits.push(value);
  }
  for (const match of source.matchAll(COPY_CALL)) {
    const value = match[3] ?? '';
    if (SENTENCE.test(value)) hits.push(value);
  }
  for (const match of source.matchAll(COPY_PROP)) {
    const value = (match[2] ?? '').slice(1, -1);
    if (SENTENCE.test(value)) hits.push(value);
  }
  for (const match of source.matchAll(JSX_TEXT)) {
    if (SENTENCE.test(match[1] ?? '')) hits.push(match[1] ?? '');
  }
  return hits;
}

/** True when the text contains a Han character. */
function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

interface CopyDebt {
  /** Path from `src/`, exactly as the scanner reports it. */
  file: string;
  /** The work package that will retire the entry. */
  wp: 'WP-4' | 'WP-5' | 'WP-6' | 'WP-7';
  /** What is still untranslated, in one line. */
  why: string;
}

/**
 * Files that still ship English copy: the panels of WP-4..WP-7.
 *
 * This list is the honest answer to "what is left". It may only shrink: a row whose file
 * no longer has untranslated copy fails the suite, which is how each work package is forced
 * to delete its own rows instead of leaving the register to rot.
 */
const COPY_DEBT_ALLOWLIST: readonly CopyDebt[] = [
  {
    file: 'src/components/console/airports/airport-copy.ts',
    wp: 'WP-6',
    why: '7 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/airport-workbench.ts',
    wp: 'WP-6',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/AirportFormDialog.tsx',
    wp: 'WP-6',
    why: '4 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/AirportListTable.tsx',
    wp: 'WP-6',
    why: '4 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/AirportsNodesSections.tsx',
    wp: 'WP-6',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/AirportsPageSections.tsx',
    wp: 'WP-6',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/AirportsPanel.tsx',
    wp: 'WP-6',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/EgressEngineCard.tsx',
    wp: 'WP-6',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/NodeBulkBar.tsx',
    wp: 'WP-6',
    why: '4 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/NodeDetailDialog.tsx',
    wp: 'WP-6',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/NodeFilterBar.tsx',
    wp: 'WP-6',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/NodeTable.tsx',
    wp: 'WP-6',
    why: '3 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/ProviderEgressDialog.tsx',
    wp: 'WP-6',
    why: '4 string literals still hold English copy',
  },
  {
    file: 'src/components/console/airports/SyncReportDialog.tsx',
    wp: 'WP-6',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/KeysPanel.tsx',
    wp: 'WP-5',
    why: '20 string literals still hold English copy',
  },
  {
    file: 'src/components/console/LogsPanel.tsx',
    wp: 'WP-4',
    why: '25 string literals still hold English copy',
  },
  {
    file: 'src/components/console/LogTable.tsx',
    wp: 'WP-4',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/me/MeAccountPanel.tsx',
    wp: 'WP-4',
    why: '10 string literals still hold English copy',
  },
  {
    file: 'src/components/console/me/MeModelsPanel.tsx',
    wp: 'WP-4',
    why: '6 string literals still hold English copy',
  },
  {
    file: 'src/components/console/me/MeUsagePanel.tsx',
    wp: 'WP-4',
    why: '15 string literals still hold English copy',
  },
  {
    file: 'src/components/console/models/AddModelDialog.tsx',
    wp: 'WP-4',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/models/model-copy.ts',
    wp: 'WP-4',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/models/ModelMatrixTable.tsx',
    wp: 'WP-4',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/ModelsPanel.tsx',
    wp: 'WP-4',
    why: '14 string literals still hold English copy',
  },
  {
    file: 'src/components/console/MyKeysPanel.tsx',
    wp: 'WP-5',
    why: '22 string literals still hold English copy',
  },
  {
    file: 'src/components/console/OverviewPanel.tsx',
    wp: 'WP-4',
    why: '21 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/CredentialDrawer.tsx',
    wp: 'WP-5',
    why: '6 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/CredentialFormDialog.tsx',
    wp: 'WP-5',
    why: '4 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/CredentialStatus.tsx',
    wp: 'WP-5',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/providers/CredentialTable.tsx',
    wp: 'WP-5',
    why: '6 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/CredentialTimeline.tsx',
    wp: 'WP-5',
    why: '6 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/CredentialToolbar.tsx',
    wp: 'WP-5',
    why: '12 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/CredentialUsagePanel.tsx',
    wp: 'WP-5',
    why: '8 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/ExpiryDialog.tsx',
    wp: 'WP-5',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/ImportKeysDialog.tsx',
    wp: 'WP-5',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/ImportSteps.tsx',
    wp: 'WP-5',
    why: '7 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/PatrolSettingsCard.tsx',
    wp: 'WP-5',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/PoolAlertBanner.tsx',
    wp: 'WP-5',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/PoolDialogs.tsx',
    wp: 'WP-5',
    why: '3 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/PoolListCard.tsx',
    wp: 'WP-5',
    why: '4 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/PoolSettingsCard.tsx',
    wp: 'WP-5',
    why: '4 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/PoolSummaryTiles.tsx',
    wp: 'WP-5',
    why: '13 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/ProviderFormDialog.tsx',
    wp: 'WP-5',
    why: '7 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/ProviderPoolCell.tsx',
    wp: 'WP-5',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/ProviderPoolPanel.tsx',
    wp: 'WP-5',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/SelectionBar.tsx',
    wp: 'WP-5',
    why: '6 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/ShortcutHelp.tsx',
    wp: 'WP-5',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/providers/TestModeMenu.tsx',
    wp: 'WP-5',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/providers/TestQueueBanner.tsx',
    wp: 'WP-5',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/providers/use-credential-actions.ts',
    wp: 'WP-5',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/providers/use-pool-controller.ts',
    wp: 'WP-5',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/providers/use-test-runner.ts',
    wp: 'WP-5',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/ProvidersPanel.tsx',
    wp: 'WP-5',
    why: '10 string literals still hold English copy',
  },
  {
    file: 'src/components/console/routes/route-copy.ts',
    wp: 'WP-6',
    why: '5 string literals still hold English copy',
  },
  {
    file: 'src/components/console/routes/RouteEditorDialog.tsx',
    wp: 'WP-6',
    why: '8 string literals still hold English copy',
  },
  {
    file: 'src/components/console/routes/RouteListTable.tsx',
    wp: 'WP-6',
    why: '3 string literals still hold English copy',
  },
  {
    file: 'src/components/console/routes/RoutePreviewDialog.tsx',
    wp: 'WP-6',
    why: '10 string literals still hold English copy',
  },
  {
    file: 'src/components/console/routes/RoutesPanel.tsx',
    wp: 'WP-6',
    why: '9 string literals still hold English copy',
  },
  {
    file: 'src/components/console/routes/TargetPoolEditor.tsx',
    wp: 'WP-6',
    why: '7 string literals still hold English copy',
  },
  {
    file: 'src/components/console/settings/AlertWebhookCard.tsx',
    wp: 'WP-6',
    why: '9 string literals still hold English copy',
  },
  {
    file: 'src/components/console/SettingsPanel.tsx',
    wp: 'WP-7',
    why: '21 string literals still hold English copy',
  },
  {
    file: 'src/components/console/UsageChart.tsx',
    wp: 'WP-4',
    why: '3 string literals still hold English copy',
  },
  {
    file: 'src/components/console/users/CreateUserDialog.tsx',
    wp: 'WP-7',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/users/EditUserDialog.tsx',
    wp: 'WP-7',
    why: '2 string literals still hold English copy',
  },
  {
    file: 'src/components/console/users/ResetPasswordDialog.tsx',
    wp: 'WP-7',
    why: '1 string literal still holds English copy',
  },
  {
    file: 'src/components/console/users/UsersListSection.tsx',
    wp: 'WP-7',
    why: '8 string literals still hold English copy',
  },
  {
    file: 'src/components/console/users/UsersTable.tsx',
    wp: 'WP-7',
    why: '3 string literals still hold English copy',
  },
  {
    file: 'src/components/console/UsersPanel.tsx',
    wp: 'WP-7',
    why: '13 string literals still hold English copy',
  },];

interface PermanentEnglish {
  /** Path or prefix that must keep English. */
  target: string;
  /** Why translating it would be wrong. */
  reason: string;
  /** The evidence a reviewer can check. */
  evidence: string;
}

/**
 * Copy that must stay English forever.
 *
 * These are not debts: the transport constants are part of the wire contract (the API is a
 * machine interface and does not negotiate a language), and they are mapped onto `api.*`
 * keys at the display edge by `api-error-copy.ts`.
 */
const PERMANENT_ENGLISH_ALLOWLIST: readonly PermanentEnglish[] = [
  {
    target: 'components/console/api/transport.ts',
    reason: 'SESSION_EXPIRED_MESSAGE / ADMIN_REQUIRED_MESSAGE are protocol constants',
    evidence: 'pinned byte for byte by tests/ui/pages.test.ts; mapped by api-error-copy.ts',
  },
  {
    target: 'i18n/messages/en/index.ts',
    reason: 'the English dictionary is the shape authority for every other language',
    evidence: 'MessageKey is keyof typeof en',
  },
];

const COMPONENT_FILES = sourceFiles('components');
const PAGE_FILES = ['app/layout.tsx', ...sourceFiles('app/login'), ...sourceFiles('app/console')];

describe('CJK lives only in the Chinese dictionary', () => {
  it('keeps src/components, src/app and globals.css free of Han characters', () => {
    const offenders = [...COMPONENT_FILES, ...PAGE_FILES]
      .filter((file) => hasCjk(read(file)))
      .map((file) => `${file}: CJK text`);
    if (hasCjk(read('app/globals.css'))) offenders.push('app/globals.css: CJK text');
    expect(offenders).toEqual([]);
  });

  it('is not fooled by a comment (the rule is about reachable copy)', () => {
    // `globals.css` carries English comments only; a Chinese comment would be a red flag
    // because nothing in the stylesheet is user-visible copy.
    expect(hasCjk('/* CJK body copy needs more leading than Latin */')).toBe(false);
    expect(hasCjk('/* 中文正文需要更大的行距 */')).toBe(true);
  });
});

describe('English copy is either translated or registered', () => {
  // The register stores `src/...` paths; the scanners below work relative to `src/`.
  const allowlisted = new Set(
    COPY_DEBT_ALLOWLIST.map((entry) => entry.file.replace(/^src\//, '')),
  );

  it('has no untranslated copy outside COPY_DEBT_ALLOWLIST', () => {
    const offenders: string[] = [];
    for (const file of [...COMPONENT_FILES, ...PAGE_FILES]) {
      if (allowlisted.has(file)) continue;
      const hits = copyHits(read(file));
      if (hits.length > 0) offenders.push(`${file}: ${hits[0] ?? ''}`);
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('has no stale entry: every row still has debt to retire', () => {
    const stale = COPY_DEBT_ALLOWLIST.filter(
      (entry) => copyHits(readRegistered(entry.file)).length === 0,
    );
    expect(
      stale.map((entry) => entry.file),
      'these rows are paid off - delete them',
    ).toEqual([]);
  });

  it('names a work package for every row', () => {
    const missing = COPY_DEBT_ALLOWLIST.filter(
      (entry) => entry.wp.length === 0 || entry.why.length === 0,
    );
    expect(missing).toEqual([]);
  });

  it('gives every permanent-English entry a reason and a real target', () => {
    for (const entry of PERMANENT_ENGLISH_ALLOWLIST) {
      expect(entry.reason.length, entry.target).toBeGreaterThan(10);
      expect(entry.evidence.length, entry.target).toBeGreaterThan(10);
      expect(() => read(entry.target), entry.target).not.toThrow();
    }
  });
});

describe('no dead copy', () => {
  const KEYS = Object.keys(en);

  it('references every dictionary key from src/**', () => {
    const haystack = [
      ...sourceFiles('components'),
      ...sourceFiles('app'),
      ...sourceFiles('i18n'),
      ...sourceFiles('lib'),
      'app/globals.css',
    ]
      .filter((file) => !file.startsWith('i18n/messages/'))
      .map(read)
      .join('\n');
    const unreferenced = KEYS.filter(
      (key) => !haystack.includes(`'${key}'`) && !haystack.includes(`"${key}"`),
    );
    expect(unreferenced, unreferenced.join(', ')).toEqual([]);
  });
});

describe('the scanner itself is not asleep', () => {
  // A guard that cannot see the header's own strings is worthless, and that is exactly
  // how the first version of this rule passed while the header stayed English.
  it('catches a double-quoted attribute', () => {
    expect(copyHits('<Button aria-label="Open navigation" />')).toEqual(['Open navigation']);
  });

  it('catches a single-quoted attribute and a spec property', () => {
    expect(copyHits("<Input placeholder='Your password' />")).toEqual(['Your password']);
    expect(copyHits("  label: 'Bulk delete keys',")).toEqual(['Bulk delete keys']);
  });

  it('catches a JSX text node and a template-literal attribute', () => {
    expect(copyHits('<p>Client traffic is served from</p>')).toEqual([
      'Client traffic is served from',
    ]);
    expect(copyHits("<p title={`Type ${value} to confirm`}>x</p>")).toEqual([
      'Type ${value} to confirm',
    ]);
  });

  it('leaves translated copy alone', () => {
    expect(copyHits('<Button aria-label={t(\'shell.nav.open\')} />')).toEqual([]);
    expect(copyHits('<h2>{t(ITEM.labelKey)}</h2>')).toEqual([]);
  });
});
