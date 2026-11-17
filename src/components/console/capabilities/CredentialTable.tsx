'use client';

import type { KeyboardEvent, ReactNode } from 'react';
import { FlaskConical, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Checkbox } from '@/components/ui/Checkbox';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import type { CredentialDto } from '@/components/console/capability-types';
import { describeTimeUntil } from '@/components/console/capabilities/capability-state';
import { describeSpan } from '@/components/console/capabilities/capability-copy';
import {
  CredentialLastCheck,
  CredentialStatusCell,
} from '@/components/console/capabilities/CredentialStatusCell';
import type { HeaderSelection } from '@/components/console/capabilities/use-credential-pool';
import { formatNumber } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';

/** What a pool row can do; the pool wires each one to a write or a dialog. */
export interface CredentialRowActions {
  onToggleSelected: (id: string, isSelected: boolean) => void;
  onToggleEnabled: (credential: CredentialDto, isEnabled: boolean) => void;
  onTest: (credential: CredentialDto) => void;
  onEdit: (credential: CredentialDto) => void;
  onDelete: (credential: CredentialDto) => void;
}

export interface CredentialTableProps extends CredentialRowActions {
  rows: readonly CredentialDto[];
  selected: ReadonlySet<string>;
  /** Keys with a write or a test in flight. */
  pendingIds: ReadonlySet<string>;
  header: HeaderSelection;
  onToggleAll: (isSelected: boolean) => void;
  now: number;
  /** Render cards instead of a table (narrow screens). */
  narrow: boolean;
}

interface RowProps extends CredentialRowActions {
  credential: CredentialDto;
  isSelected: boolean;
  isPending: boolean;
  now: number;
}

function ExpiryText({ credential, now }: { credential: CredentialDto; now: number }): ReactNode {
  const { t } = useI18n();
  if (credential.expiresAt === null) return <span className="text-muted">{'—'}</span>;
  if (credential.expiresAt <= now) {
    return <span className="text-danger">{t('capability.credential.stateExpired')}</span>;
  }
  return <span>{describeSpan(t, describeTimeUntil(credential.expiresAt, now))}</span>;
}

function RowButtons(props: RowProps): ReactNode {
  const { t } = useI18n();
  const { credential, isPending } = props;
  return (
    <div className="flex items-center justify-end gap-1.5">
      <Switch
        size="sm"
        checked={credential.enabled}
        pending={isPending}
        label={t('capability.credential.switchLabel', { label: credential.label })}
        onCheckedChange={(isEnabled) => {
          props.onToggleEnabled(credential, isEnabled);
        }}
      />
      <Button
        size="sm"
        variant="secondary"
        loading={isPending}
        loadingLabel={t('capability.credential.testing')}
        aria-label={t('capability.credential.testOne', { label: credential.label })}
        leftIcon={<FlaskConical size={12} aria-hidden="true" />}
        onClick={() => {
          props.onTest(credential);
        }}
      >
        {t('capability.credential.test')}
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="h-8 w-8"
        aria-label={t('capability.credential.edit', { label: credential.label })}
        onClick={() => {
          props.onEdit(credential);
        }}
      >
        <Pencil size={14} aria-hidden="true" />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        className="h-8 w-8"
        aria-label={t('capability.credential.delete', { label: credential.label })}
        onClick={() => {
          props.onDelete(credential);
        }}
      >
        <Trash2 size={14} aria-hidden="true" />
      </Button>
    </div>
  );
}

function LabelBlock({ credential }: { credential: CredentialDto }): ReactNode {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium text-text" title={credential.label}>
        {credential.label}
      </p>
      <p className="mono truncate text-xs text-muted">{credential.keyHint}</p>
      {credential.note ? (
        <p className="truncate text-[11px] leading-4 text-muted" title={credential.note}>
          {credential.note}
        </p>
      ) : null}
    </div>
  );
}

function CredentialTableRow(props: RowProps): ReactNode {
  const { credential, isSelected, now } = props;
  const { t } = useI18n();
  // A focused row is a route to the editor for keyboard users; Enter acts only on the row.
  function handleKeyDown(event: KeyboardEvent<HTMLTableRowElement>): void {
    if (event.key === 'Enter' && event.target === event.currentTarget) props.onEdit(credential);
  }
  return (
    <TableRow hover tabIndex={0} onKeyDown={handleKeyDown} aria-label={credential.label}>
      <TableCell className="w-8">
        <Checkbox
          checked={isSelected}
          label={t('capability.credential.select', { label: credential.label })}
          onCheckedChange={(next) => {
            props.onToggleSelected(credential.id, next);
          }}
        />
      </TableCell>
      <TableCell className="max-w-[14rem]">
        <LabelBlock credential={credential} />
      </TableCell>
      <TableCell>
        <CredentialStatusCell credential={credential} now={now} />
      </TableCell>
      <TableCell>
        <CredentialLastCheck credential={credential} now={now} />
      </TableCell>
      <TableCell numeric className="whitespace-nowrap text-xs">
        <span>{formatNumber(credential.successCount)}</span>
        <span className="text-muted"> / </span>
        <span className={credential.failureCount > 0 ? 'text-danger' : undefined}>
          {formatNumber(credential.failureCount)}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap text-xs">
        <ExpiryText credential={credential} now={now} />
      </TableCell>
      <TableCell numeric className="text-xs">
        {credential.rpmLimit ?? '—'}
      </TableCell>
      <TableCell>
        <RowButtons {...props} />
      </TableCell>
    </TableRow>
  );
}

function CredentialCard(props: RowProps): ReactNode {
  const { t } = useI18n();
  const { credential, isSelected, now } = props;
  return (
    <Card className="space-y-2.5">
      <div className="flex items-start gap-2.5">
        <Checkbox
          checked={isSelected}
          label={t('capability.credential.select', { label: credential.label })}
          onCheckedChange={(next) => {
            props.onToggleSelected(credential.id, next);
          }}
        />
        <LabelBlock credential={credential} />
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <CredentialStatusCell credential={credential} now={now} />
        <CredentialLastCheck credential={credential} now={now} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span className="tabular">
          {formatNumber(credential.successCount)} / {formatNumber(credential.failureCount)}
        </span>
        <ExpiryText credential={credential} now={now} />
      </div>
      <RowButtons {...props} />
    </Card>
  );
}

/**
 * The credential table of an upstream: select, label and masked key, status, last test,
 * success / failure counts, expiry, RPM and the row actions. Below 640 px it is a list of
 * cards, so a pool is as usable on a phone as on a desktop.
 */
export function CredentialTable({
  rows,
  selected,
  pendingIds,
  header,
  onToggleAll,
  now,
  narrow,
  ...actions
}: CredentialTableProps): ReactNode {
  const { t } = useI18n();
  const rowProps = (credential: CredentialDto): RowProps => ({
    ...actions,
    credential,
    now,
    isSelected: selected.has(credential.id),
    isPending: pendingIds.has(credential.id),
  });
  if (narrow) {
    return (
      <ul className="space-y-2.5" aria-label={t('capability.credential.caption')}>
        {rows.map((credential) => (
          <li key={credential.id}>
            <CredentialCard {...rowProps(credential)} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Table minWidth={980} caption={t('capability.credential.caption')}>
      <TableHeader>
        <TableRow>
          <TableHead className="w-8">
            <Checkbox
              checked={header === 'all'}
              indeterminate={header === 'some'}
              label={t('capability.credential.selectAll')}
              onCheckedChange={onToggleAll}
            />
          </TableHead>
          <TableHead>{t('capability.credential.colKey')}</TableHead>
          <TableHead>{t('capability.credential.colStatus')}</TableHead>
          <TableHead>{t('capability.credential.colLastCheck')}</TableHead>
          <TableHead title={t('capability.credential.colCountsHint')}>
            {t('capability.credential.colCounts')}
          </TableHead>
          <TableHead>{t('capability.credential.colExpires')}</TableHead>
          <TableHead>{t('capability.credential.colRpm')}</TableHead>
          <TableHead align="right">{t('capability.credential.colActions')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((credential) => (
          <CredentialTableRow key={credential.id} {...rowProps(credential)} />
        ))}
      </TableBody>
    </Table>
  );
}
