/**
 * Where asset files live and which content types the library accepts (spec §5.8).
 *
 * Deliberately a stand-alone module: `repository.ts`, `store.ts`, `purge.ts` and `serve.ts`
 * all need the root directory and the type table, and `store` and `repository` importing
 * each other for them would be a cycle (lesson L-15). Nothing here touches the database.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { getMediaAssetsDir } from '@/lib/env';
import { AssetMimeError } from '../errors';
import type { AssetKind } from '../types';

/** One row of the whitelist: the only content types the library will ever store. */
export interface AssetMimeEntry {
  mime: string;
  /** Extension on disk and in `Content-Disposition`; never taken from an upstream. */
  extension: string;
  kind: AssetKind;
}

/**
 * The whitelist. SVG and HTML are absent on purpose: they execute script when opened
 * from the site's own origin, which is the stored-XSS vector the sniffing exists to block.
 */
export const ASSET_MIME_TABLE: readonly AssetMimeEntry[] = [
  { mime: 'image/png', extension: 'png', kind: 'image' },
  { mime: 'image/jpeg', extension: 'jpg', kind: 'image' },
  { mime: 'image/webp', extension: 'webp', kind: 'image' },
  { mime: 'image/gif', extension: 'gif', kind: 'image' },
  { mime: 'video/mp4', extension: 'mp4', kind: 'video' },
  { mime: 'video/webm', extension: 'webm', kind: 'video' },
  { mime: 'audio/mpeg', extension: 'mp3', kind: 'audio' },
  { mime: 'audio/wav', extension: 'wav', kind: 'audio' },
  { mime: 'audio/ogg', extension: 'ogg', kind: 'audio' },
];

const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const EXTENSION_PATTERN = /^[a-z0-9]{1,8}$/;
const DRIVE_LETTER_PATTERN = /^[A-Za-z]:/;
const PART_FILE_SUFFIX = '.part';

/** Whitelist entry for a canonical MIME type, or `null` when it is not stored. */
export function findMimeEntry(mime: string): AssetMimeEntry | null {
  return ASSET_MIME_TABLE.find((entry) => entry.mime === mime) ?? null;
}

/**
 * Which library bucket a MIME type belongs to.
 *
 * @throws AssetMimeError when the type is outside the whitelist.
 */
export function kindOfMime(mime: string): AssetKind {
  const entry = findMimeEntry(mime);
  if (!entry) throw new AssetMimeError(`content type ${mime} is not an accepted media type`);
  return entry.kind;
}

/**
 * File extension for a whitelisted MIME type.
 *
 * @throws AssetMimeError when the type is outside the whitelist.
 */
export function extensionForMime(mime: string): string {
  const entry = findMimeEntry(mime);
  if (!entry) throw new AssetMimeError(`content type ${mime} is not an accepted media type`);
  return entry.extension;
}

/** Absolute root of the store; a relative `MEDIA_ASSETS_DIR` resolves against the cwd. */
export function resolveAssetsRoot(): string {
  return path.resolve(process.cwd(), getMediaAssetsDir());
}

/**
 * Content-addressed location relative to the root: `<sha[0:2]>/<sha[2:4]>/<sha256>.<ext>`.
 * Always forward slashes: the value is stored in the database, which a standby host on
 * another operating system may read.
 *
 * @throws Error when either input is not what the store itself produces.
 */
export function storagePathFor(sha256: string, extension: string): string {
  if (!SHA256_PATTERN.test(sha256)) {
    throw new Error(`storagePathFor: not a lowercase hex sha256: ${sha256.slice(0, 80)}`);
  }
  if (!EXTENSION_PATTERN.test(extension)) {
    throw new Error(`storagePathFor: not a plain file extension: ${extension.slice(0, 20)}`);
  }
  return `${sha256.slice(0, 2)}/${sha256.slice(2, 4)}/${sha256}.${extension}`;
}

/** Why a stored path is refused, or `null` when it is a plain relative path. */
function describeUnsafePath(storagePath: string): string | null {
  if (storagePath.length === 0) return 'empty';
  if (storagePath.includes('\0') || storagePath.includes('\\')) return 'control or backslash';
  if (storagePath.startsWith('/') || DRIVE_LETTER_PATTERN.test(storagePath)) return 'absolute';
  if (storagePath.split('/').some((segment) => segment === '..' || segment === '')) {
    return 'parent or empty segment';
  }
  return null;
}

/**
 * Turn a database `storage_path` into a file path inside the root.
 *
 * Rows are only written by this module, so a path that escapes the root means the table
 * was tampered with; refusing it keeps a forged row from reading arbitrary files.
 *
 * @throws Error when the path is absolute or climbs out of the root.
 */
export function absolutePathFor(storagePath: string): string {
  const reason = describeUnsafePath(storagePath);
  if (reason) throw new Error(`absolutePathFor: refusing storage path (${reason})`);
  const root = resolveAssetsRoot();
  const resolved = path.join(root, ...storagePath.split('/'));
  const relative = path.relative(root, resolved);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('absolutePathFor: refusing storage path (outside the asset root)');
  }
  return resolved;
}

/**
 * A fresh temporary file path inside the root, so the later `rename` stays on one
 * filesystem and is atomic. The name is random: the content hash is not known yet.
 */
export function newPartFilePath(): string {
  return path.join(resolveAssetsRoot(), `${randomUUID()}${PART_FILE_SUFFIX}`);
}
