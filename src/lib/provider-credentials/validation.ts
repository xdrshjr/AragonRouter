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

/* Operations: metadata, patrol, events, usage and large-pool management. */
export const CREDENTIAL_NOTE_MAX = 200;
export const RPM_LIMIT_MIN = 1;
export const RPM_LIMIT_MAX = 100_000;
export const EXPIRY_SOON_DAYS = 7;
export const PATROL_INTERVAL_MIN = 5;
export const PATROL_INTERVAL_MAX = 1440;
export const PATROL_INTERVAL_DEFAULT = 30;
export const PATROL_BATCH = 10;
export const PATROL_SWEEP_SLOTS = 3;
export const PATROL_GLOBAL_CONCURRENCY = 3;
export const PATROL_TICK_BUDGET_MS = 45_000;
export const AUTO_DISABLE_MAX = 20;
export const EVENT_FLAP_WINDOW_MS = 60_000;
export const EVENT_FLAP_MAX = 6;
export const EVENTS_PER_PROVIDER_MAX = 5000;
export const EVENTS_RETENTION_DAYS = 30;
export const EVENTS_LIST_LIMIT_DEFAULT = 50;
export const EVENTS_LIST_LIMIT_MAX = 200;
export const EVENT_DETAIL_MAX = 200;
export const FILTER_SCOPE_MAX = 2000;
export const LIST_OFFSET_MAX = 5000;
export const USAGE_WINDOWS = ['1h', '24h', '7d'] as const;
export const UNDO_DELETE_MAX = 19;
/** How long the Undo button stays on screen. The delete itself is immediate. */
export const UNDO_DELETE_MS = 8000;
/**
 * How long a deleted key stays recoverable from `credential_trash`.
 *
 * Not an environment variable on purpose: an operator has no reason to tune it, and a
 * `TRASH_TTL_MS=0` would silently mean "no undo at all".
 */
export const TRASH_TTL_MS = 24 * 60 * 60 * 1000;
/** Most ids one `POST .../credentials/restore` may name. */
export const TRASH_RESTORE_MAX = 500;
export const IMPORT_FORMATS = ['keys', 'key-label'] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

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

/** A bulk `filter` matched a different number of keys than the operator confirmed. */
export class CredentialScopeChangedError extends Error {
  constructor(readonly actual: number) {
    super('the list changed since it was confirmed');
    this.name = 'CredentialScopeChangedError';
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

/* ------------------------------------------------------------------ metadata */

/** Validate a note; `undefined` = not provided, `null` = clear it. */
export function normalizeCredentialNote(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') throw new CredentialValidationError('note must be a string');
  const note = value.replace(CONTROL_CHARACTERS, ' ').trim();
  if (note.length === 0) return null;
  if (note.length > CREDENTIAL_NOTE_MAX) {
    throw new CredentialValidationError(`note must be at most ${CREDENTIAL_NOTE_MAX} characters`);
  }
  return note;
}

/** Validate a soft RPM limit; `undefined` = not provided, `null` = clear it. */
export function normalizeRpmLimit(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const valid =
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= RPM_LIMIT_MIN &&
    value <= RPM_LIMIT_MAX;
  if (!valid) {
    throw new CredentialValidationError(
      `rpmLimit must be an integer between ${RPM_LIMIT_MIN} and ${RPM_LIMIT_MAX}`,
    );
  }
  return value as number;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
const END_OF_DAY_MS = 24 * 60 * 60 * 1000 - 1;

/**
 * Validate an expiry as epoch ms; `undefined` = not provided, `null` = clear it.
 *
 * A bare `YYYY-MM-DD` expires at the end of that UTC day. Anything else must be an
 * ISO 8601 timestamp. A moment that already passed is rejected: setting an expiry in
 * the past would silently take the key out of service.
 */
export function normalizeExpiresAt(value: unknown, now: number): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const message = 'expiresAt must be an ISO 8601 date string or null';
  if (typeof value !== 'string') throw new CredentialValidationError(message);
  const text = value.trim();
  const dateOnly = DATE_ONLY.test(text);
  if (!dateOnly && !DATE_TIME.test(text)) throw new CredentialValidationError(message);
  const parsed = dateOnly ? Date.parse(`${text}T00:00:00.000Z`) : Date.parse(text);
  if (!Number.isFinite(parsed)) throw new CredentialValidationError(message);
  const at = dateOnly ? parsed + END_OF_DAY_MS : parsed;
  if (at <= now) throw new CredentialValidationError('expiresAt must be in the future');
  return at;
}

/* ------------------------------------------------------------------ key lists */

/** Result of reading a pasted or uploaded key list. */
export interface ParsedKeyLines {
  totalLines: number;
  blankLines: number;
  commentLines: number;
  /** Accepted keys in file order, duplicates inside the file already removed. */
  keys: string[];
  /** Same order as `keys`: the 1-based source line and the label of `key-label` rows. */
  entries: Array<{ key: string; line: number; label?: string }>;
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

/** Split `KEY<,|TAB>label` at the first separator; the label may contain commas. */
function splitKeyAndLabel(line: string): { keyPart: string; label: string | null } {
  const at = line.search(/[,\t]/);
  if (at < 0) return { keyPart: line, label: null };
  return { keyPart: line.slice(0, at), label: line.slice(at + 1).trim() };
}

interface ParsedRow {
  key: string;
  label?: string;
  problem?: string;
}

function readRow(trimmed: string, format: ImportFormat): ParsedRow {
  if (format === 'keys') {
    const key = stripWrapping(trimmed.replace(/[,;]$/, '').trim()).trim();
    return { key, problem: describeKeyProblem(key) ?? undefined };
  }
  const { keyPart, label } = splitKeyAndLabel(trimmed);
  const key = stripWrapping(keyPart.trim()).trim();
  const keyProblem = describeKeyProblem(key);
  if (keyProblem) return { key, problem: keyProblem };
  if (label && label.length > CREDENTIAL_LABEL_MAX) return { key, problem: 'label_too_long' };
  return { key, label: label || undefined };
}

/**
 * Parse a `.txt` key list.
 *
 * `keys` (default): one key per line. Blank lines and `#` comments are skipped, one pair
 * of wrapping quotes and a trailing `,` / `;` are removed, and a line with whitespace
 * inside (e.g. `Bearer sk-...`) is reported instead of guessed at.
 *
 * `key-label`: `KEY`, then a `,` or TAB, then the label (everything after the first
 * separator, trimmed). A missing or empty label falls back to the numbered default; a
 * label over {@link CREDENTIAL_LABEL_MAX} characters rejects the line (`label_too_long`).
 */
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
    if (row.problem) {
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
