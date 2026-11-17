'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Gauge, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardTitle } from '@/components/ui/Card';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import {
  deleteCapabilityQuota,
  listCapabilityQuotas,
  putCapabilityQuota,
} from '@/components/console/api';
import type {
  CapabilityAdminDto,
  QuotaOverrideDto,
} from '@/components/console/capability-types';
import {
  UNIT_KEYS,
  describeFailure,
  pickLabel,
} from '@/components/console/capabilities/capability-copy';
import { DailyLimitEditor } from '@/components/console/capabilities/DailyLimitEditor';
import { QuotaOverrideDialog } from '@/components/console/capabilities/QuotaOverrideDialog';
import type { ScopeType } from '@/components/console/capabilities/ScopePicker';
import { useFailureToast } from '@/components/console/capabilities/use-failure-toast';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useCardLayout } from '@/components/console/capabilities/use-card-layout';
import { formatNumber } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';

export interface QuotasTabProps {
  capabilities: readonly CapabilityAdminDto[];
  /** Persist a capability's default daily limit (shared with the matrix). */
  onSaveDefault: (capability: CapabilityAdminDto, value: number) => Promise<boolean>;
}

function DefaultLimits({ capabilities, onSaveDefault }: QuotasTabProps): ReactNode {
  const { t, locale } = useI18n();
  return (
    <Card className="space-y-3">
      <CardTitle description={t('capability.quotas.defaultsBody')}>
        {t('capability.quotas.defaultsTitle')}
      </CardTitle>
      <ul className="divide-y divide-border">
        {capabilities.map((capability) => {
          const name = pickLabel(capability.label, locale);
          return (
            <li
              key={capability.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span className="text-sm text-text">{name}</span>
              <DailyLimitEditor
                value={capability.defaultDailyLimit}
                unitLabel={t(UNIT_KEYS[capability.quotaUnit])}
                label={t('capability.matrix.limitLabel', { name })}
                onSave={(value) => onSaveDefault(capability, value)}
              />
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

interface OverrideRowsProps {
  narrow: boolean;
  rows: readonly QuotaOverrideDto[];
  capabilities: readonly CapabilityAdminDto[];
  onSave: (row: QuotaOverrideDto, value: number) => Promise<boolean>;
  onDelete: (row: QuotaOverrideDto) => void;
}

interface OverrideRowProps {
  row: QuotaOverrideDto;
  capability: CapabilityAdminDto | undefined;
  onSave: OverrideRowsProps['onSave'];
  onDelete: OverrideRowsProps['onDelete'];
}

/** The pieces one override is made of; the table row and the card draw them differently. */
function useOverrideParts({ row, capability, onSave }: OverrideRowProps) {
  const { t, locale } = useI18n();
  const name = capability ? pickLabel(capability.label, locale) : row.capabilityId;
  return {
    name,
    editor: (
      <DailyLimitEditor
        value={row.dailyLimit}
        unitLabel={capability ? t(UNIT_KEYS[capability.quotaUnit]) : ''}
        label={t('capability.quotas.limitOf', { scope: row.scopeLabel, name })}
        onSave={(value) => onSave(row, value)}
      />
    ),
  };
}

interface RemoveProps {
  row: QuotaOverrideDto;
  name: string;
  onDelete: OverrideRowProps['onDelete'];
}

function RemoveButton({ row, name, onDelete }: RemoveProps): ReactNode {
  const { t } = useI18n();
  return (
    <Button
      size="sm"
      variant="ghost"
      leftIcon={<Trash2 size={12} aria-hidden="true" />}
      aria-label={t('capability.quotas.removeNamed', { scope: row.scopeLabel, name })}
      onClick={() => {
        onDelete(row);
      }}
    >
      {t('capability.quotas.remove')}
    </Button>
  );
}

function OverrideCard(props: OverrideRowProps): ReactNode {
  const { t } = useI18n();
  const { row } = props;
  const parts = useOverrideParts(props);
  return (
    <Card className="space-y-2">
      <p className="flex items-center justify-between gap-2 text-sm">
        <span className="mono truncate">{row.scopeLabel}</span>
        <span className="text-xs text-muted">{parts.name}</span>
      </p>
      {parts.editor}
      <div className="flex items-center justify-between gap-2 text-xs text-muted">
        <span>
          {t('capability.quotas.colUsed')}: {formatNumber(row.usedToday)}
        </span>
        <RemoveButton row={row} name={parts.name} onDelete={props.onDelete} />
      </div>
    </Card>
  );
}

function OverrideTableRow(props: OverrideRowProps): ReactNode {
  const { row } = props;
  const parts = useOverrideParts(props);
  return (
    <TableRow hover>
      <TableCell>
        <span className="mono text-xs" title={row.scopeId}>
          {row.scopeLabel}
        </span>
      </TableCell>
      <TableCell className="text-xs">{parts.name}</TableCell>
      <TableCell>{parts.editor}</TableCell>
      <TableCell numeric className="text-xs">
        {formatNumber(row.usedToday)}
      </TableCell>
      <TableCell>
        <div className="flex justify-end">
          <RemoveButton row={row} name={parts.name} onDelete={props.onDelete} />
        </div>
      </TableCell>
    </TableRow>
  );
}

const rowKey = (row: QuotaOverrideDto): string =>
  `${row.scopeType}:${row.scopeId}:${row.capabilityId}`;

/** The overrides as a table, or as cards below 640 px. */
function OverrideRows(props: OverrideRowsProps): ReactNode {
  const { narrow, rows, capabilities, onSave, onDelete } = props;
  const { t } = useI18n();
  const capabilityOf = (row: QuotaOverrideDto): CapabilityAdminDto | undefined =>
    capabilities.find((capability) => capability.id === row.capabilityId);
  if (narrow) {
    return (
      <ul className="space-y-2.5 p-3" aria-label={t('capability.quotas.overridesCaption')}>
        {rows.map((row) => (
          <li key={rowKey(row)}>
            <OverrideCard
              row={row}
              capability={capabilityOf(row)}
              onSave={onSave}
              onDelete={onDelete}
            />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Table minWidth={640} caption={t('capability.quotas.overridesCaption')}>
      <TableHeader>
        <TableRow>
          <TableHead>{t('capability.quotas.colScope')}</TableHead>
          <TableHead>{t('capability.quotas.colCapability')}</TableHead>
          <TableHead>{t('capability.quotas.colLimit')}</TableHead>
          <TableHead>{t('capability.quotas.colUsed')}</TableHead>
          <TableHead align="right">{t('capability.quotas.colActions')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <OverrideTableRow
            key={rowKey(row)}
            row={row}
            capability={capabilityOf(row)}
            onSave={onSave}
            onDelete={onDelete}
          />
        ))}
      </TableBody>
    </Table>
  );
}

/** The override list of one scope type with its inline save and its confirmed removal. */
function useOverrides(scopeType: ScopeType) {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const loader = useCallback(
    (signal: AbortSignal) => listCapabilityQuotas(scopeType, signal),
    [scopeType],
  );
  const query = useAdminQuery(loader, [scopeType]);
  const [removeTarget, setRemoveTarget] = useState<QuotaOverrideDto | null>(null);
  const [removeFailure, setRemoveFailure] = useState<string | null>(null);
  const [isRemoving, setIsRemoving] = useState(false);

  async function save(row: QuotaOverrideDto, value: number): Promise<boolean> {
    try {
      await putCapabilityQuota({
        scopeType: row.scopeType,
        scopeId: row.scopeId,
        capabilityId: row.capabilityId,
        dailyLimit: value,
      });
      toast.push({ title: t('capability.quotas.saved'), tone: 'success' });
      query.refresh();
      return true;
    } catch (cause) {
      reportFailure(cause, 'capability.quotas.saveFailed');
      return false;
    }
  }

  async function confirmRemove(): Promise<void> {
    if (removeTarget === null) return;
    const { scopeType: type, scopeId, capabilityId } = removeTarget;
    setIsRemoving(true);
    setRemoveFailure(null);
    try {
      await deleteCapabilityQuota({ scopeType: type, scopeId, capabilityId });
      toast.push({ title: t('capability.quotas.removed'), tone: 'success' });
      setRemoveTarget(null);
      query.refresh();
    } catch (cause) {
      setRemoveFailure(describeFailure(t, cause, 'capability.quotas.removeFailed'));
    } finally {
      setIsRemoving(false);
    }
  }

  return {
    query,
    save,
    confirmRemove,
    removeTarget,
    setRemoveTarget,
    removeFailure,
    setRemoveFailure,
    isRemoving,
  };
}

/** Loading, failure, empty (with the next step) or the rows of the override list. */
interface OverrideBodyProps {
  overrides: ReturnType<typeof useOverrides>;
  scopeType: ScopeType;
  capabilities: readonly CapabilityAdminDto[];
}

function OverrideBody({ overrides, scopeType, capabilities }: OverrideBodyProps): ReactNode {
  const { t } = useI18n();
  const isNarrow = useCardLayout();
  const { query } = overrides;
  // A query keeps its previous answer while the next scope loads: never show it as this one.
  const rows = (query.data ?? []).filter((row) => row.scopeType === scopeType);
  if (query.loading || (query.fetching && rows.length === 0)) {
    return <LoadingBlock label={t('common.state.loading')} />;
  }
  if (query.error !== null) {
    return (
      <div className="p-4">
        <ErrorState
          compact
          title={t('capability.quotas.loadFailed')}
          message={describeFailure(t, query.error, 'capability.error.load')}
          action={
            <Button size="sm" variant="secondary" onClick={query.refresh}>
              {t('capability.error.retry')}
            </Button>
          }
        />
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Gauge size={18} />}
        title={t('capability.quotas.emptyTitle')}
        description={t('capability.quotas.emptyBody')}
      />
    );
  }
  return (
    <OverrideRows
      narrow={isNarrow}
      rows={rows}
      capabilities={capabilities}
      onSave={overrides.save}
      onDelete={(row) => {
        overrides.setRemoveFailure(null);
        overrides.setRemoveTarget(row);
      }}
    />
  );
}

interface HeaderProps {
  scopeType: ScopeType;
  onScopeChange: (scopeType: ScopeType) => void;
  onAdd: () => void;
}

/** The overrides card header: its title, the accounts / keys switch and "add override". */
function OverridesHeader({ scopeType, onScopeChange, onAdd }: HeaderProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
      <CardTitle description={t('capability.quotas.overridesBody')}>
        {t('capability.quotas.overridesTitle')}
      </CardTitle>
      <div className="flex items-center gap-2">
        <Tabs
          label={t('capability.quotas.scope')}
          value={scopeType}
          onChange={onScopeChange}
          items={[
            { value: 'user', label: t('capability.quotas.scopeUser') },
            { value: 'key', label: t('capability.quotas.scopeKey') },
          ]}
        />
        <Button
          size="sm"
          variant="primary"
          leftIcon={<Plus size={13} aria-hidden="true" />}
          onClick={onAdd}
        >
          {t('capability.quotas.add')}
        </Button>
      </div>
    </div>
  );
}

/**
 * The quotas tab: the default daily limit of each capability (inline editors, shared with the
 * matrix) and, below it, the per-account and per-key overrides with the usage so far today.
 * Removing an override restores inheritance and keeps today's counter.
 */
export function QuotasTab({ capabilities, onSaveDefault }: QuotasTabProps): ReactNode {
  const { t, locale } = useI18n();
  const [scopeType, setScopeType] = useState<ScopeType>('user');
  const [isAdding, setIsAdding] = useState(false);
  const overrides = useOverrides(scopeType);
  const target = overrides.removeTarget;
  const targetCapability = capabilities.find(
    (capability) => capability.id === target?.capabilityId,
  );
  return (
    <div className="space-y-4">
      <DefaultLimits capabilities={capabilities} onSaveDefault={onSaveDefault} />
      <Card flush className="overflow-hidden">
        <OverridesHeader
          scopeType={scopeType}
          onScopeChange={setScopeType}
          onAdd={() => {
            setIsAdding(true);
          }}
        />
        <OverrideBody overrides={overrides} scopeType={scopeType} capabilities={capabilities} />
      </Card>
      <QuotaOverrideDialog
        open={isAdding}
        scopeType={scopeType}
        capabilities={capabilities}
        onClose={() => {
          setIsAdding(false);
        }}
        onSaved={overrides.query.refresh}
      />
      <ConfirmDialog
        open={target !== null}
        title={t('capability.quotas.removeTitle', {
          scope: target?.scopeLabel ?? '',
          name: targetCapability
            ? pickLabel(targetCapability.label, locale)
            : (target?.capabilityId ?? ''),
        })}
        description={t('capability.quotas.removeBody')}
        confirmLabel={t('capability.quotas.remove')}
        destructive
        busy={overrides.isRemoving}
        error={overrides.removeFailure}
        onConfirm={() => {
          void overrides.confirmRemove();
        }}
        onCancel={() => {
          overrides.setRemoveTarget(null);
        }}
      />
    </div>
  );
}
