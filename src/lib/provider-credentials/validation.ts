import { hmacSha256Hex } from '@/lib/crypto';
import { getEncryptionKeyHex } from '@/lib/env';

/** Single source of truth for the pool limits; the console mirrors these values. */
export const CREDENTIAL_LABEL_MAX = 64;
export const CREDENTIAL_KEY_MIN = 8;
export const CREDENTIAL_KEY_MAX = 4096;
export const PROVIDER_CREDENTIALS_MAX = 2000;
export const IMPORT_KEYS_MAX = 1000;
export const IMPORT_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
export const IMPORT_LABEL_PREFIX_MAX = 32;
export const IMPORT_INVALID_REPORT_MAX = 100;
export const BULK_IDS_MAX = 500;
export const PROBE_BATCH_IDS_MAX = 25;
export const PROBE_CONCURRENCY_MAX = 10;
export const PROBE_CONCURRENCY_DEFAULT = 5;
export const LIST_LIMIT_DEFAULT = 50;
export const LIST_LIMIT_MAX = 500;
export const KEY_MAX_ATTEMPTS_MIN = 1;
export const KEY_MAX_ATTEMPTS_MAX = 10;
export const KEY_MAX_ATTEMPTS_DEFAULT = 3;
export const DEFAULT_IMPORT_LABEL_PREFIX = 'Key';

/**
 * Shortest credential still identified by its first/last four characters.
 *
 * Below this length the mask hides the whole key instead: revealing eight
 * characters of a nine-character key would hand the console - and anyone reading
 * an admin response or a screenshot of it - a near-complete copy of the upstream
 * secret. Real provider credentials (`sk-ant-...`, `sk-proj-...`) are far longer.
 */
const MASK_MIN_PARTIAL_LENGTH = 16;

/** Redact an upstream key for display: never returns the full secret. */
export function maskKey(key: string): string {
  if (!key) return '';
  const trimmed = key.trim();
  if (trimmed.length < MASK_MIN_PARTIAL_LENGTH) return '••••';
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

export class CredentialValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialValidationError';
  }
}

export class CredentialNotFoundError extends Error {
  constructor(message = 'credential not found') {
    super(message);
    this.name = 'CredentialNotFoundError';
  }
}

export class CredentialConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CredentialConflictError';
  }
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const WHITESPACE = /\s/;

/** Why a key is unusable, or `null` when it is fine. Never echoes the key. */
export function describeKeyProblem(
  key: string,
  minLength: number = CREDENTIAL_KEY_MIN,
): string | null {
  if (key.length < minLength) return `shorter than ${minLength} characters`;
  if (key.length > CREDENTIAL_KEY_MAX) return `longer than ${CREDENTIAL_KEY_MAX} characters`;
  if (CONTROL_CHARACTERS.test(key)) return 'contains control characters';
  if (WHITESPACE.test(key)) return 'contains whitespace';
  return null;
}

/** Validate a single upstream key typed or pasted by the operator. */
export function normalizeCredentialKey(
  value: unknown,
  minLength: number = CREDENTIAL_KEY_MIN,
): string {
  if (typeof value !== 'string') throw new CredentialValidationError('apiKey must be a string');
  const key = value.trim();
  if (key.length === 0) throw new CredentialValidationError('apiKey must not be empty');
  const problem = describeKeyProblem(key, minLength);
  if (problem) throw new CredentialValidationError(`apiKey ${problem}`);
  return key;
}

/** Validate a label; `undefined` means "not provided". */
export function normalizeCredentialLabel(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new CredentialValidationError('label must be a string');
  const label = value.replace(CONTROL_CHARACTERS, '').trim();
  if (label.length === 0) return undefined;
  if (label.length > CREDENTIAL_LABEL_MAX) {
    throw new CredentialValidationError(`label must be at most ${CREDENTIAL_LABEL_MAX} characters`);
  }
  return label;
}

/**
 * Keyed fingerprint used for de-duplication.
 *
 * HMAC (not a bare SHA-256) so a leaked database cannot be used to confirm a guessed
 * key offline without also holding `ENCRYPTION_KEY`.
 */
export function fingerprintKey(key: string, secret: string = getEncryptionKeyHex()): string {
  return hmacSha256Hex(secret, `credential:${key}`);
}

/** Result of reading a pasted or uploaded key list. */
export interface ParsedKeyLines {
  totalLines: number;
  blankLines: number;
  commentLines: number;
  /** Accepted keys in file order, duplicates inside the file already removed. */
  keys: string[];
  duplicateInFile: number;
  /** Line numbers (1-based) and reasons only: line content is never reported. */
  invalid: Array<{ line: number; reason: string }>;
}

function stripWrapping(line: string): string {
  let value = line;
  const first = value[0];
  const last = value[value.length - 1];
  const quoted = value.length >= 2 && (first === '"' || first === "'") && last === first;
  if (quoted) value = value.slice(1, -1);
  return value;
}

/**
 * Parse a `.txt` key list: one key per line.
 *
 * Blank lines and `#` comments are skipped, one pair of wrapping quotes and a trailing
 * `,` / `;` are removed, and a line with whitespace inside (e.g. `Bearer sk-...`) is
 * reported instead of guessed at.
 */
export function parseKeyLines(text: string): ParsedKeyLines {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = source.split(/\r\n|\n|\r/);
  const result: ParsedKeyLines = {
    totalLines: lines.length,
    blankLines: 0,
    commentLines: 0,
    keys: [],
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
    const key = stripWrapping(trimmed.replace(/[,;]$/, '').trim()).trim();
    const problem = describeKeyProblem(key);
    if (problem) {
      result.invalid.push({ line: index + 1, reason: problem });
      return;
    }
    if (seen.has(key)) {
      result.duplicateInFile += 1;
      return;
    }
    seen.add(key);
    result.keys.push(key);
  });
  return result;
}
