import type { CredentialEvent, CredentialPublic } from '@/lib/types';
import { scrubKeyShaped } from './events';
import { listCredentialRows, toCredentialPublic, type FilterOptions } from './repository';

const BOM = '﻿';
const COLUMNS = [
  'label',
  'maskedKey',
  'enabled',
  'health',
  'availability',
  'lastStatus',
  'lastCheckedAt',
  'lastUsedAt',
  'successCount',
  'failureCount',
  'note',
  'expiresAt',
  'createdAt',
] as const;

/** Characters a spreadsheet reads as the start of a formula. */
const FORMULA_LEAD = /^[=+\-@\t\r]/;

/**
 * One RFC 4180 cell. A text cell that would be read as a formula gets a leading `'`, so a
 * label like `=HYPERLINK(...)` is shown, not run, when an operator opens the file.
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  const safe = typeof value === 'string' && FORMULA_LEAD.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function rowOf(credential: CredentialPublic): Array<string | number | boolean | null> {
  return [
    credential.label,
    credential.maskedKey,
    credential.enabled,
    credential.health,
    credential.availability,
    credential.lastStatus,
    credential.lastCheckedAt,
    credential.lastUsedAt,
    credential.successCount,
    credential.failureCount,
    credential.note,
    credential.expiresAt,
    credential.createdAt,
  ];
}

/**
 * Metadata of a pool as CSV (UTF-8 with a BOM so Excel detects it). It carries the
 * masked key only: the export is for audits and hand-over, never for moving secrets.
 */
export function exportCredentialsCsv(providerId: string, options: FilterOptions = {}): string {
  const now = options.now ?? Date.now();
  const lines = [COLUMNS.join(',')];
  for (const row of listCredentialRows(providerId, { ...options, now })) {
    lines.push(rowOf(toCredentialPublic(row, now)).map(csvCell).join(','));
  }
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** `credentials-<providerId>-<YYYYMMDD>.csv`; the id is a UUID, never a user-chosen name. */
export function exportFileName(providerId: string, now: number = Date.now()): string {
  const day = new Date(now).toISOString().slice(0, 10).replace(/-/g, '');
  return `credentials-${providerId}-${day}.csv`;
}

const EVENT_COLUMNS = [
  'createdAt',
  'kind',
  'actor',
  'label',
  'fromHealth',
  'toHealth',
  'detail',
] as const;

/**
 * A timeline as CSV. `detail` is scrubbed again here (not trusted just because it was
 * scrubbed when stored) and every text cell goes through {@link csvCell}.
 */
export function buildEventsCsv(events: readonly CredentialEvent[]): string {
  const lines: string[] = [EVENT_COLUMNS.join(',')];
  for (const event of events) {
    const detail = event.detail ? scrubKeyShaped(event.detail) : null;
    const cells = [
      event.createdAt,
      event.kind,
      event.actor,
      event.label,
      event.fromHealth,
      event.toHealth,
      detail,
    ];
    lines.push(cells.map(csvCell).join(','));
  }
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** `aragon-credential-events-<YYYY-MM-DD>.csv`: no provider or key name in the file name. */
export function eventsExportFileName(now: number = Date.now()): string {
  return `aragon-credential-events-${new Date(now).toISOString().slice(0, 10)}.csv`;
}
