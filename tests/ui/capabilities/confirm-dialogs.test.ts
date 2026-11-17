/**
 * AC-36 (RW-11): every destructive confirmation names what it is about to destroy and locks
 * its confirm button while the request is in flight. The dialogs live behind a portal, which
 * the static renderer does not draw, so the rule is pinned where it is written: the title
 * copy takes the target's name, and every `ConfirmDialog` of the two consoles passes `busy`.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  assetDisplayName,
  shortJobId,
} from '@/components/console/capabilities/capability-state';
import { en, zh } from '../support/i18n';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));
const CONSOLES = ['components/console/capabilities', 'components/console/media'];

function sourcesOf(directory: string): Array<{ file: string; text: string }> {
  return readdirSync(join(SRC, directory))
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => ({ file: `${directory}/${name}`, text: readFileSync(join(SRC, directory, name), 'utf8') }));
}

/** Every `<ConfirmDialog ... />` element of a source, from its opening tag to its `/>`. */
function confirmDialogsIn(text: string): string[] {
  return [...text.matchAll(/<ConfirmDialog\b[\s\S]*?\n\s*\/>/g)].map((match) => match[0]);
}

describe('destructive confirmations name their target', () => {
  it('words the title of each of them with the name of what goes', () => {
    expect(en('capability.assets.deleteTitle', { name: 'cat.png' })).toBe('Delete cat.png?');
    expect(en('capability.jobs.cancelTitle', { id: 'abcdef01' })).toBe('Cancel job abcdef01?');
    expect(en('capability.quotas.removeTitle', { scope: 'alice', name: 'Images' })).toBe(
      'Remove the override of alice for Images?',
    );
    expect(en('media.asset.deleteTitle', { name: 'cat.png' })).toBe('Delete cat.png?');
    expect(en('media.job.cancelTitle', { name: 'a calm lake' })).toBe('Cancel the video "a calm lake"?');
    expect(en('capability.provider.deleteTitle', { name: 'Seedream' })).toBe('Delete Seedream?');
  });

  it('does the same in Chinese', () => {
    expect(zh('capability.assets.deleteTitle', { name: 'cat.png' })).toContain('cat.png');
    expect(zh('capability.jobs.cancelTitle', { id: 'abcdef01' })).toContain('abcdef01');
    expect(zh('capability.quotas.removeTitle', { scope: 'alice', name: '图片' })).toContain('alice');
    expect(zh('media.asset.deleteTitle', { name: 'cat.png' })).toContain('cat.png');
    expect(zh('media.job.cancelTitle', { name: '清晨的湖面' })).toContain('清晨的湖面');
  });

  it('passes the name to the title in every dialog source', () => {
    const pins: Array<[string, RegExp]> = [
      ['components/console/capabilities/AssetsParts.tsx', /deleteTitle', \{ name:/],
      ['components/console/capabilities/JobsParts.tsx', /cancelTitle', \{ id:/],
      ['components/console/capabilities/QuotasTab.tsx', /removeTitle', \{\s*scope:/],
      ['components/console/capabilities/DeleteProviderDialog.tsx', /deleteTitle', \{ name:/],
      ['components/console/media/use-asset-actions.tsx', /deleteTitle', \{ name:/],
      ['components/console/media/JobCard.tsx', /cancelTitle', \{ name:/],
    ];
    for (const [file, pattern] of pins) {
      expect(readFileSync(join(SRC, file), 'utf8'), file).toMatch(pattern);
    }
  });

  it('shows the label of a key in the notice of its delete dialog', () => {
    const dialogs = readFileSync(join(SRC, 'components/console/capabilities/CredentialDialogs.tsx'), 'utf8');
    expect(dialogs).toContain('<DeleteCredentialNotice label={credential?.label ?? \'\'} />');
  });
});

describe('every confirmation locks its confirm button while it works', () => {
  const dialogs = CONSOLES.flatMap(sourcesOf).flatMap(({ file, text }) =>
    confirmDialogsIn(text).map((block) => ({ file, block })),
  );

  it('finds the confirmations of both consoles', () => {
    expect(dialogs.length).toBeGreaterThanOrEqual(9);
  });

  it('passes `busy` to every one of them', () => {
    for (const { file, block } of dialogs) {
      expect(block, `${file} has a ConfirmDialog without busy`).toMatch(/\bbusy=/);
    }
  });
});

describe('how a target is named', () => {
  it('uses the title of an asset, or the start of its id when it has none', () => {
    expect(assetDisplayName({ title: 'Sunset', id: '0123456789abcdef' })).toBe('Sunset');
    expect(assetDisplayName({ title: null, id: '0123456789abcdef' })).toBe('01234567');
  });

  it('shortens a job id to eight characters', () => {
    expect(shortJobId('0123456789abcdef')).toBe('01234567');
    expect(shortJobId('abc')).toBe('abc');
  });
});

describe('the Test menu and the dialogs it opens (RW-11 4)', () => {
  it('hands focus back to its trigger before the chosen action opens a dialog', () => {
    const menu = readFileSync(join(SRC, 'components/console/capabilities/TestMenu.tsx'), 'utf8');
    const choose = menu.slice(menu.indexOf('const choose'));
    expect(choose.indexOf('menu.focusTrigger()')).toBeGreaterThan(-1);
    expect(choose.indexOf('menu.focusTrigger()')).toBeLessThan(choose.indexOf('action()'));
  });

  it('hangs its panel from the left edge of the trigger, which opens the card row', () => {
    const menu = readFileSync(join(SRC, 'components/console/capabilities/TestMenu.tsx'), 'utf8');
    // From the right edge the 15 rem panel would leave the card on the left (and, on a phone,
    // the screen).
    expect(menu).toMatch(/MENU_CLASS =\s*'absolute left-0 /);
    expect(menu).not.toContain('absolute right-0');
  });
});
