/** Shared CSV primitives (RFC 4180 cells, spreadsheet-safe, Excel-friendly BOM). */

/** UTF-8 byte order mark so Excel detects the encoding. */
export const CSV_BOM = '﻿';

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

/** A whole document: BOM, header, CRLF-joined rows and a trailing CRLF. */
export function buildCsv(
  header: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | boolean | null | undefined>>,
): string {
  const lines = [header.join(','), ...rows.map((row) => row.map(csvCell).join(','))];
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}
