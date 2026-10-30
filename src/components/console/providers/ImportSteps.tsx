'use client';

import { useRef, useState, type DragEvent, type ReactNode, type RefObject } from 'react';
import { FileText, Upload } from 'lucide-react';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { Switch } from '@/components/ui/Switch';
import { cn } from '@/components/ui/cn';
import { formatNumber } from '@/components/console/format';
import {
  checkImportLimits,
  describeImportLimit,
  parseKeyLines,
  type ParsedKeyLines,
} from '@/components/console/credential-import';
import {
  IMPORT_FORMAT_HINTS,
  IMPORT_FORMAT_LABELS,
  IMPORT_HINT,
  IMPORT_PRIVACY_NOTE,
  countKeys,
  describeDuplicate,
} from '@/components/console/credential-copy';
import { countWillImport } from '@/components/console/providers/import-dialog-state';
import {
  IMPORT_FORMATS,
  IMPORT_LABEL_PREFIX_MAX_LENGTH,
  type ImportDuplicate,
  type ImportFormat,
  type ImportInvalidLine,
  type ImportReport,
} from '@/components/console/types';

/** The native picker, kept off-screen; the "choose a file" button opens it. */
function HiddenFileInput({
  inputRef,
  onFile,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onFile: (file: File) => void;
}): ReactNode {
  return (
    <input
      ref={inputRef}
      type="file"
      accept=".txt,text/plain"
      className="sr-only"
      tabIndex={-1}
      aria-label="Key list file"
      onChange={(event) => {
        const file = event.target.files?.[0];
        if (file) onFile(file);
        event.target.value = '';
      }}
    />
  );
}

interface FileDropZoneProps {
  fileName: string | null;
  disabled: boolean;
  onFile: (file: File) => void;
}

/** A drop target with a "choose a file" fallback; the native picker stays keyboard-reachable. */
function FileDropZone({ fileName, disabled, onFile }: FileDropZoneProps): ReactNode {
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file && !disabled) onFile(file);
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => {
        setDragging(false);
      }}
      onDrop={handleDrop}
      className={cn(
        'flex flex-col items-center gap-2 rounded-card border border-dashed px-4 py-5 text-center',
        'transition-colors duration-150',
        dragging
          ? 'border-brand bg-[color:var(--brand-soft)]'
          : 'border-border-strong bg-surface-2',
      )}
    >
      <Upload size={18} aria-hidden="true" className="text-muted" />
      <p className="text-sm text-text">
        {fileName ? (
          <span className="inline-flex items-center gap-1.5">
            <FileText size={14} aria-hidden="true" />
            <span className="mono text-xs">{fileName}</span>
          </span>
        ) : (
          'Drop a .txt file here, or'
        )}{' '}
        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="font-medium text-brand underline-offset-2 hover:underline disabled:opacity-50"
        >
          choose a file
        </button>
      </p>
      <HiddenFileInput inputRef={inputRef} onFile={onFile} />
      <p className="text-xs text-muted">{IMPORT_HINT}</p>
    </div>
  );
}

function LocalPreview({
  parsed,
  limitMessage,
}: {
  parsed: ParsedKeyLines;
  limitMessage: string | null;
}): ReactNode {
  return (
    <div aria-live="polite" className="rounded-md border border-border bg-surface-2 px-3 py-2">
      <p className="text-xs text-text">
        <span className="tabular font-medium">{countKeys(parsed.keys.length)}</span> found
        {parsed.invalid.length > 0 ? `, ${parsed.invalid.length} invalid` : ''}
        {parsed.duplicateInFile > 0 ? `, ${parsed.duplicateInFile} repeated in the file` : ''}.
      </p>
      {limitMessage ? <p className="mt-1 text-xs leading-5 text-warning">{limitMessage}</p> : null}
    </div>
  );
}

export interface ChooseStepProps {
  text: string;
  fileName: string | null;
  format?: ImportFormat;
  /** Keys already in the pool, for the 2000-key ceiling. */
  poolSize: number;
  error: string | null;
  disabled: boolean;
  onTextChange: (text: string) => void;
  onFormatChange?: (format: ImportFormat) => void;
  /** Ctrl/Cmd + Enter in the paste area: go on to the review. */
  onSubmit?: () => void;
  onFile: (file: File) => void;
}

/** Which of the two line shapes the list uses. A real radio group: arrow keys move. */
function FormatSwitch({
  format,
  disabled,
  onChange,
}: {
  format: ImportFormat;
  disabled: boolean;
  onChange: (format: ImportFormat) => void;
}): ReactNode {
  return (
    <fieldset className="space-y-1.5" disabled={disabled}>
      <legend className="label-caps">Format</legend>
      <div className="flex flex-wrap gap-4">
        {IMPORT_FORMATS.map((option) => (
          <label key={option} className="flex items-center gap-2 text-sm text-text">
            <input
              type="radio"
              name="import-format"
              value={option}
              checked={format === option}
              onChange={() => {
                onChange(option);
              }}
              className="h-4 w-4 accent-[color:var(--brand)]"
            />
            {IMPORT_FORMAT_LABELS[option]}
          </label>
        ))}
      </div>
      <p className="mono text-[11px] leading-4 text-muted">{IMPORT_FORMAT_HINTS[format]}</p>
    </fieldset>
  );
}

/** Drop target plus a paste area, with an instant local preview of what was understood. */
export function ChooseStep(props: ChooseStepProps): ReactNode {
  const { text, poolSize, disabled, error, format = 'keys' } = props;
  const parsed = text.length > 0 ? parseKeyLines(text, { format }) : null;
  const limit = parsed ? checkImportLimits(parsed.keys.length, poolSize) : null;
  return (
    <div className="space-y-3">
      {props.onFormatChange ? (
        <FormatSwitch format={format} disabled={disabled} onChange={props.onFormatChange} />
      ) : null}
      <FileDropZone fileName={props.fileName} disabled={disabled} onFile={props.onFile} />
      <Field label="Or paste the list" hint={`${IMPORT_PRIVACY_NOTE} Ctrl + Enter to review.`}>
        {({ id, describedBy }) => (
          <Textarea
            id={id}
            value={text}
            rows={6}
            spellCheck={false}
            autoComplete="off"
            aria-describedby={describedBy}
            disabled={disabled}
            placeholder={'sk-first-key\nsk-second-key'}
            className="mono text-xs"
            onChange={(event) => {
              props.onTextChange(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                props.onSubmit?.();
              }
            }}
          />
        )}
      </Field>
      {parsed ? (
        <LocalPreview parsed={parsed} limitMessage={limit ? describeImportLimit(limit) : null} />
      ) : null}
      {error ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

interface StatProps {
  label: string;
  value: number;
  tone?: 'brand' | 'warning';
}

function Stat({ label, value, tone }: StatProps): ReactNode {
  return (
    <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
      <dt className="label-caps">{label}</dt>
      <dd
        className={cn(
          'tabular mt-0.5 text-lg font-semibold leading-6',
          tone === 'brand' && 'text-brand',
          tone === 'warning' && 'text-warning',
          !tone && 'text-text',
        )}
      >
        {formatNumber(value)}
      </dd>
    </div>
  );
}

/** The counters of a (dry-run or final) report. Only counts - never a line of the file. */
export function ReportStats({ report }: { report: ImportReport }): ReactNode {
  const invalidTone = report.invalidTotal > 0 ? 'warning' : undefined;
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <Stat label="Total lines" value={report.totalLines} />
      <Stat
        label={report.dryRun ? 'Will import' : 'Imported'}
        value={countWillImport(report)}
        tone="brand"
      />
      <Stat label="Repeated in file" value={report.duplicateInFile} />
      <Stat label="Already in pool" value={report.alreadyInPool} />
      <Stat label="Invalid" value={report.invalidTotal} tone={invalidTone} />
      <Stat label="Blank or comment" value={report.blankLines + report.commentLines} />
    </dl>
  );
}

/** Line numbers and reasons of the rejected lines, capped by the gateway at 100. */
export function InvalidLines({
  lines,
  total,
}: {
  lines: readonly ImportInvalidLine[];
  total: number;
}): ReactNode {
  if (lines.length === 0) return null;
  return (
    <div className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2">
      <p className="text-xs font-medium text-text">Lines that will be skipped</p>
      <ul className="mt-1 max-h-32 space-y-0.5 overflow-auto text-xs text-muted">
        {lines.map((entry) => (
          <li key={entry.line}>
            <span className="mono text-text">Line {entry.line}</span> · {entry.reason}
          </li>
        ))}
      </ul>
      {total > lines.length ? (
        <p className="mt-1 text-xs text-muted">and {total - lines.length} more</p>
      ) : null}
    </div>
  );
}

/** Keys already in the pool, each pointed at the label it collides with (no key text). */
export function DuplicateLines({
  rows,
  total,
}: {
  rows: readonly ImportDuplicate[];
  total: number;
}): ReactNode {
  if (rows.length === 0) return null;
  return (
    <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
      <p className="text-xs font-medium text-text">Already in the pool</p>
      <ul className="mt-1 max-h-32 space-y-0.5 overflow-auto text-xs text-muted">
        {rows.map((row) => (
          <li key={row.line}>{describeDuplicate(row.line, row.existingLabel)}</li>
        ))}
      </ul>
      {total > rows.length ? (
        <p className="mt-1 text-xs text-muted">and {total - rows.length} more</p>
      ) : null}
    </div>
  );
}

export interface ReviewStepProps {
  report: ImportReport;
  labelPrefix: string;
  enableImported: boolean;
  error: string | null;
  disabled: boolean;
  onPrefixChange: (value: string) => void;
  onEnableChange: (value: boolean) => void;
}

/** Dry-run result plus the two options that only matter once the import is confirmed. */
export function ReviewStep(props: ReviewStepProps): ReactNode {
  const { report, labelPrefix, enableImported, error, disabled } = props;
  const prefix = labelPrefix.trim() || 'Key';
  return (
    <div className="space-y-3">
      <ReportStats report={report} />
      <InvalidLines lines={report.invalid} total={report.invalidTotal} />
      <DuplicateLines rows={report.duplicates} total={report.duplicatesTotal} />
      <Field
        label="Label prefix"
        hint={`Optional. Keys are named “${prefix} 1”, “${prefix} 2” and so on.`}
      >
        {({ id, describedBy }) => (
          <Input
            id={id}
            value={labelPrefix}
            maxLength={IMPORT_LABEL_PREFIX_MAX_LENGTH}
            placeholder="Key"
            autoComplete="off"
            aria-describedby={describedBy}
            disabled={disabled}
            onChange={(event) => {
              props.onPrefixChange(event.target.value);
            }}
          />
        )}
      </Field>
      <Switch
        checked={enableImported}
        onCheckedChange={props.onEnableChange}
        label="Enable imported keys"
        description={
          enableImported
            ? 'Imported keys join the rotation at once'
            : 'Imported keys stay switched off'
        }
        disabled={disabled}
      />
      {error ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Result of the import, with the invalid lines that were skipped. */
export function DoneStep({ report }: { report: ImportReport }): ReactNode {
  return (
    <div className="space-y-3" aria-live="polite">
      <p className="text-sm text-text">
        {report.imported > 0
          ? `${countKeys(report.imported)} added to the pool.`
          : 'Nothing was added: every key in the file was already in the pool or invalid.'}
      </p>
      <ReportStats report={report} />
      <InvalidLines lines={report.invalid} total={report.invalidTotal} />
      <DuplicateLines rows={report.duplicates} total={report.duplicatesTotal} />
    </div>
  );
}
