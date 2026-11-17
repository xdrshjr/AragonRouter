import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AssetMimeError } from '@/lib/media/errors';
import {
  ASSET_MIME_TABLE,
  absolutePathFor,
  extensionForMime,
  kindOfMime,
  newPartFilePath,
  resolveAssetsRoot,
  storagePathFor,
} from '@/lib/media/assets/paths';
import { makeAssetsRoot } from './fixtures';

const SHA = 'ab12'.padEnd(64, 'c');

describe('asset paths', () => {
  let assets: ReturnType<typeof makeAssetsRoot>;

  beforeEach(() => {
    assets = makeAssetsRoot();
    process.env.MEDIA_ASSETS_DIR = assets.root;
  });

  afterEach(() => {
    delete process.env.MEDIA_ASSETS_DIR;
    assets.dispose();
  });

  it('shards_the_storage_path_by_the_first_four_hex_digits', () => {
    expect(storagePathFor(SHA, 'png')).toBe(`ab/12/${SHA}.png`);
  });

  it.each([
    ['too short', 'abcd', 'png'],
    ['upper case', SHA.toUpperCase(), 'png'],
    ['non hex', 'z'.repeat(64), 'png'],
    ['dotted extension', SHA, '.png'],
    ['traversing extension', SHA, '../x'],
    ['empty extension', SHA, ''],
  ])('refuses_a_storage_path_for_%s', (_label, sha, extension) => {
    expect(() => storagePathFor(sha, extension)).toThrow(/storagePathFor/);
  });

  it('resolves_the_absolute_path_inside_the_configured_root', () => {
    const absolute = absolutePathFor(storagePathFor(SHA, 'mp4'));
    expect(absolute).toBe(path.join(assets.root, 'ab', '12', `${SHA}.mp4`));
  });

  it('resolves_a_relative_root_against_the_working_directory', () => {
    process.env.MEDIA_ASSETS_DIR = './data/media-relative';
    expect(resolveAssetsRoot()).toBe(path.resolve(process.cwd(), 'data/media-relative'));
  });

  it.each([
    ['parent segment', '../secret.png'],
    ['nested parent segment', 'ab/../../secret.png'],
    ['absolute posix', '/etc/passwd'],
    ['windows drive', 'C:/Windows/system32/x.dll'],
    ['windows drive with backslash', 'C:\\Windows\\x.dll'],
    ['backslash', 'ab\\12\\x.png'],
    ['empty segment', 'ab//x.png'],
    ['nul byte', 'ab/x\0.png'],
    ['empty', ''],
  ])('refuses_to_resolve_%s', (_label, storagePath) => {
    expect(() => absolutePathFor(storagePath)).toThrow(/absolutePathFor/);
  });

  it('puts_temporary_files_directly_under_the_root_so_rename_stays_on_one_filesystem', () => {
    const first = newPartFilePath();
    expect(path.dirname(first)).toBe(assets.root);
    expect(first.endsWith('.part')).toBe(true);
    expect(newPartFilePath()).not.toBe(first);
  });
});

describe('mime table', () => {
  it('lists_exactly_the_nine_whitelisted_types_with_unique_extensions', () => {
    expect(ASSET_MIME_TABLE.map((entry) => entry.mime).sort()).toEqual([
      'audio/mpeg',
      'audio/ogg',
      'audio/wav',
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
      'video/mp4',
      'video/webm',
    ]);
    const extensions = ASSET_MIME_TABLE.map((entry) => entry.extension);
    expect(new Set(extensions).size).toBe(extensions.length);
  });

  it.each([
    ['image/png', 'image', 'png'],
    ['image/jpeg', 'image', 'jpg'],
    ['video/mp4', 'video', 'mp4'],
    ['audio/mpeg', 'audio', 'mp3'],
  ])('maps_%s_to_its_kind_and_extension', (mime, kind, extension) => {
    expect(kindOfMime(mime)).toBe(kind);
    expect(extensionForMime(mime)).toBe(extension);
  });

  it.each(['image/svg+xml', 'text/html', 'application/pdf'])(
    'rejects_%s_as_outside_the_whitelist',
    (mime) => {
      expect(() => kindOfMime(mime)).toThrow(AssetMimeError);
      expect(() => extensionForMime(mime)).toThrow(AssetMimeError);
    },
  );
});
