import { queryAll, withTransaction } from '@/lib/db';
import type { CredentialImportReport } from '@/lib/types';
import {
  assertRoomFor,
  insertCredentialRow,
  nextPosition,
  parseEnabled,
  parseFlag,
  UNKNOWN_ACTOR,
  type ActionContext,
} from './crud';
import { appendCredentialEvent } from './events';
import { requireProvider } from './repository';
import {
  CredentialValidationError,
  DEFAULT_IMPORT_LABEL_PREFIX,
  IMPORT_FORMATS,
  IMPORT_INVALID_REPORT_MAX,
  IMPORT_KEYS_MAX,
  IMPORT_LABEL_PREFIX_MAX,
  fingerprintKey,
  normalizeCredentialLabel,
  parseKeyLines,
  type ImportFormat,
} from './validation';

export interface ImportInput {
  text?: unknown;
  keys?: unknown;
  labelPrefix?: unknown;
  enabled?: unknown;
  dryRun?: unknown;
  format?: unknown;
}

function readImportSource(input: ImportInput): string {
  const hasText = input.text !== undefined && input.text !== null;
  const hasKeys = input.keys !== undefined && input.keys !== null;
  if (hasText === hasKeys) {
    throw new CredentialValidationError('provide exactly one of text or keys');
  }
  if (hasText) {
    if (typeof input.text !== 'string') {
      throw new CredentialValidationError('text must be a string');
    }
    return input.text;
  }
  const keys = input.keys;
  if (!Array.isArray(keys) || keys.some((entry) => typeof entry !== 'string')) {
    throw new CredentialValidationError('keys must be an array of strings');
  }
  return keys.join('\n');
}

function readFormat(value: unknown): ImportFormat {
  if (value === undefined || value === null) return 'keys';
  if (typeof value === 'string' && (IMPORT_FORMATS as readonly string[]).includes(value)) {
    return value as ImportFormat;
  }
  throw new CredentialValidationError(`format must be one of ${IMPORT_FORMATS.join(', ')}`);
}

function readLabelPrefix(value: unknown): string {
  if (value === undefined || value === null || value === '') return DEFAULT_IMPORT_LABEL_PREFIX;
  if (typeof value !== 'string') {
    throw new CredentialValidationError('labelPrefix must be a string');
  }
  const prefix = normalizeCredentialLabel(value);
  if (!prefix) return DEFAULT_IMPORT_LABEL_PREFIX;
  if (prefix.length > IMPORT_LABEL_PREFIX_MAX) {
    throw new CredentialValidationError(
      `labelPrefix must be at most ${IMPORT_LABEL_PREFIX_MAX} characters`,
    );
  }
  return prefix;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface PoolRow {
  label: string;
  key_fingerprint: string;
}

/** Highest `{prefix} {n}` already used, so labels never repeat after deletions. */
function highestLabelNumber(rows: readonly PoolRow[], prefix: string): number {
  const pattern = new RegExp(`^${escapeRegExp(prefix)} (\\d+)$`);
  let highest = 0;
  for (const { label } of rows) {
    const match = pattern.exec(label);
    if (match) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

interface FreshEntry {
  key: string;
  label?: string;
  fingerprint: string;
}

/**
 * Import a `.txt` key list into a provider's pool.
 *
 * `format: 'keys'` (default) is one key per line; `'key-label'` is `KEY,label` or
 * `KEY<TAB>label`. Parsing and validation are authoritative here; the console only
 * previews. Every valid new key is written in one transaction (all or nothing). With
 * `dryRun` nothing is written and `imported` reports how many keys *would* be added. The
 * report names line numbers and reasons, and points a duplicate at the label of the key
 * it collides with - never at line content or any key fragment.
 *
 * Labels are not unique, so a repeated or already-used label is imported as given.
 *
 * @throws CredentialValidationError when the input is unusable or over a limit.
 */
export function importCredentials(
  providerId: string,
  input: ImportInput,
  now: number = Date.now(),
  context: ActionContext = { actor: UNKNOWN_ACTOR },
): CredentialImportReport {
  const source = readImportSource(input);
  const prefix = readLabelPrefix(input.labelPrefix);
  const enabled = parseEnabled(input.enabled, true);
  const dryRun = parseFlag(input.dryRun, 'dryRun');
  const parsed = parseKeyLines(source, { format: readFormat(input.format) });
  if (parsed.keys.length > IMPORT_KEYS_MAX) {
    throw new CredentialValidationError(`an import may contain at most ${IMPORT_KEYS_MAX} keys`);
  }
  return withTransaction(() => {
    requireProvider(providerId);
    const rows = queryAll<PoolRow>(
      'SELECT label, key_fingerprint FROM provider_credentials WHERE provider_id = ?',
      [providerId],
    );
    const known = new Map(rows.map((row) => [row.key_fingerprint, row.label]));
    const fresh: FreshEntry[] = [];
    const duplicates: CredentialImportReport['duplicates'] = [];
    let duplicatesTotal = 0;
    for (const entry of parsed.entries) {
      const fingerprint = fingerprintKey(entry.key);
      const existingLabel = known.get(fingerprint);
      if (existingLabel === undefined) {
        fresh.push({ key: entry.key, label: entry.label, fingerprint });
        continue;
      }
      duplicatesTotal += 1;
      if (duplicates.length < IMPORT_INVALID_REPORT_MAX) {
        duplicates.push({ line: entry.line, existingLabel });
      }
    }
    assertRoomFor(providerId, fresh.length);
    const report: CredentialImportReport = {
      dryRun,
      totalLines: parsed.totalLines,
      blankLines: parsed.blankLines,
      commentLines: parsed.commentLines,
      candidates: parsed.keys.length,
      imported: fresh.length,
      duplicateInFile: parsed.duplicateInFile,
      alreadyInPool: duplicatesTotal,
      invalid: parsed.invalid.slice(0, IMPORT_INVALID_REPORT_MAX),
      invalidTotal: parsed.invalid.length,
      credentialIds: [],
      duplicates,
      duplicatesTotal,
    };
    if (dryRun || fresh.length === 0) return report;
    const basePosition = nextPosition(providerId);
    let defaultNumber = highestLabelNumber(rows, prefix);
    fresh.forEach((entry, index) => {
      defaultNumber += entry.label === undefined ? 1 : 0;
      report.credentialIds.push(
        insertCredentialRow({
          providerId,
          apiKey: entry.key,
          label: entry.label ?? `${prefix} ${defaultNumber}`,
          enabled,
          position: basePosition + index,
          fingerprint: entry.fingerprint,
          now,
        }),
      );
    });
    appendCredentialEvent({
      providerId,
      credentialId: '',
      label: `${fresh.length} keys`,
      kind: 'imported',
      detail: `${fresh.length} added, ${duplicatesTotal} duplicates`,
      actor: context.actor,
      now,
    });
    return report;
  });
}
