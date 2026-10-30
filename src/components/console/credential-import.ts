import {
  CREDENTIAL_KEY_MAX_LENGTH,
  CREDENTIAL_LABEL_MAX_LENGTH,
  CREDENTIAL_KEY_MIN_LENGTH,
  IMPORT_FILE_MAX_BYTES,
  IMPORT_KEYS_MAX,
  PROVIDER_CREDENTIALS_MAX,
  type ImportFormat,
  type ImportInvalidLine,
} from '@/components/console/types';

/**
 * Browser-side mirror of the gateway's `.txt` key-list parser, used for the instant preview.
 *
 * The gateway stays the authority (the dialog still runs a dry run before importing); this
 * copy exists so choosing a file shows its shape without a round trip, and so a pasted list
 * can be sanity-checked offline. It follows the same rules, in the same order:
 *
 *  1. split on CRLF / LF / CR, drop a leading BOM, trim every line;
 *  2. a blank line and a `#` comment are counted and skipped;
 *  3. a trailing `,` or `;` and one pair of wrapping quotes are removed;
 *  4. the key must be 8..4096 characters with no control characters and no whitespace
 *     (so `Bearer sk-...` is reported, not guessed at);
 *  5. a repeat inside the file keeps the first copy.
 *
 * With `format: 'key-label'` a line is `KEY`, a `,` or Tab, then the label (everything
 * after the first separator, trimmed; at most 64 characters, else `label_too_long`).
 * The same fixed cases (`tests/shared/import-cases.json`) drive this copy and the gateway's.
 *
 * A problem is reported as a line number and a reason, never as the line itself: this
 * module is the place most likely to hold a plaintext key, so it never echoes one.
 */

export const REASON_TOO_SHORT = `shorter than ${CREDENTIAL_KEY_MIN_LENGTH} characters`;
export const REASON_TOO_LONG = `longer than ${CREDENTIAL_KEY_MAX_LENGTH} characters`;
export const REASON_CONTROL = 'contains control characters';
export const REASON_WHITESPACE = 'contains whitespace';
export const REASON_LABEL_TOO_LONG = 'label_too_long';

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const WHITESPACE = /\s/;

export interface ParsedKeyLines {
  totalLines: number;
  blankLines: number;
  commentLines: number;
  /** Accepted keys in file order, in-file duplicates already removed. */
  keys: string[];
  /** Same order as `keys`: the 1-based source line and the label of a `key-label` row. */
  entries: ParsedKeyEntry[];
  duplicateInFile: number;
  invalid: ImportInvalidLine[];
}

export interface ParsedKeyEntry {
  key: string;
  line: number;
  label?: string;
}

/** Why a key is unusable, or `null`. Same checks and order as the gateway. */
export function describeKeyProblem(key: string): string | null {
  if (key.length < CREDENTIAL_KEY_MIN_LENGTH) return REASON_TOO_SHORT;
  if (key.length > CREDENTIAL_KEY_MAX_LENGTH) return REASON_TOO_LONG;
  if (CONTROL_CHARACTERS.test(key)) return REASON_CONTROL;
  if (WHITESPACE.test(key)) return REASON_WHITESPACE;
  return null;
}

function stripWrapping(line: string): string {
  const first = line[0];
  const last = line[line.length - 1];
  const quoted = line.length >= 2 && (first === '"' || first === "'") && last === first;
  return quoted ? line.slice(1, -1) : line;
}

interface ParsedRow {
  key: string;
  label?: string;
  problem?: string;
}

/** Split `KEY<,|Tab>label` at the first separator; the label may hold commas. */
function splitKeyAndLabel(line: string): { keyPart: string; label: string | null } {
  const at = line.search(/[,\t]/);
  if (at < 0) return { keyPart: line, label: null };
  return { keyPart: line.slice(0, at), label: line.slice(at + 1).trim() };
}

function readRow(trimmed: string, format: ImportFormat): ParsedRow {
  if (format === 'keys') {
    const key = stripWrapping(trimmed.replace(/[,;]$/, '').trim()).trim();
    return { key, problem: describeKeyProblem(key) ?? undefined };
  }
  const { keyPart, label } = splitKeyAndLabel(trimmed);
  const key = stripWrapping(keyPart.trim()).trim();
  const keyProblem = describeKeyProblem(key);
  if (keyProblem !== null) return { key, problem: keyProblem };
  if (label !== null && label.length > CREDENTIAL_LABEL_MAX_LENGTH) {
    return { key, problem: REASON_LABEL_TOO_LONG };
  }
  return { key, label: label || undefined };
}

/** Parse a key list the way the gateway will. */
export function parseKeyLines(
  text: string,
  options: { format?: ImportFormat } = {},
): ParsedKeyLines {
  const format = options.format ?? 'keys';
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = source.split(/\r\n|\n|\r/);
  const result: ParsedKeyLines = {
    totalLines: lines.length,
    blankLines: 0,
    commentLines: 0,
    keys: [],
    entries: [],
    duplicateInFile: 0,
    invalid: [],
  };
  const seen = new Set<string>();
  lines.forEach((raw, index) => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      result.blankLines += 1;
      return;
    }
    if (trimmed.startsWith('#')) {
      result.commentLines += 1;
      return;
    }
    const row = readRow(trimmed, format);
    if (row.problem !== undefined) {
      result.invalid.push({ line: index + 1, reason: row.problem });
      return;
    }
    if (seen.has(row.key)) {
      result.duplicateInFile += 1;
      return;
    }
    seen.add(row.key);
    result.keys.push(row.key);
    result.entries.push({ key: row.key, line: index + 1, label: row.label });
  });
  return result;
}

export type ImportLimitProblem = 'too_many_keys' | 'pool_too_large' | null;

/**
 * Whether the parsed list fits the gateway's limits: 1000 keys per import and 2000 per
 * pool. The pool total is only known to the gateway once keys already stored are counted,
 * so `poolSize` is the console's current figure and the dry run has the last word.
 */
export function checkImportLimits(keyCount: number, poolSize: number): ImportLimitProblem {
  if (keyCount > IMPORT_KEYS_MAX) return 'too_many_keys';
  if (poolSize + keyCount > PROVIDER_CREDENTIALS_MAX) return 'pool_too_large';
  return null;
}

export function describeImportLimit(problem: Exclude<ImportLimitProblem, null>): string {
  if (problem === 'too_many_keys') {
    return (
      `One import takes at most ${IMPORT_KEYS_MAX} keys. ` +
      'Split the file and import it in parts.'
    );
  }
  return `A pool holds at most ${PROVIDER_CREDENTIALS_MAX} keys. Remove some keys or import fewer.`;
}

/** `null` when the file may be read, else the reason it must not be. */
export function checkImportFile(file: { name: string; size: number }): string | null {
  if (file.size > IMPORT_FILE_MAX_BYTES) {
    return `That file is larger than ${IMPORT_FILE_MAX_BYTES / (1024 * 1024)} MiB.`;
  }
  if (file.size === 0) return 'That file is empty.';
  return null;
}

/**
 * Whether decoded file text is plausibly UTF-8 text.
 *
 * `File.text()` replaces undecodable bytes with U+FFFD and decodes UTF-16 without a BOM as
 * a string of NULs, so either marker means the file would import as garbage: say so instead
 * of previewing nonsense.
 */
export function looksLikeText(text: string): boolean {
  return !text.includes('\uFFFD') && !text.includes('\u0000');
}
