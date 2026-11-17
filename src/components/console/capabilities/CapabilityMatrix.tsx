'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import type { CapabilityAdminDto } from '@/components/console/capability-types';
import {
  buildChecklist,
  type ChecklistStepId,
  type NextActionKind,
} from '@/components/console/capabilities/capability-state';
import { KIND_KEYS, UNIT_KEYS, pickLabel } from '@/components/console/capabilities/capability-copy';
import { CapabilityIcon } from '@/components/console/capabilities/CapabilityIcon';
import { DailyLimitEditor } from '@/components/console/capabilities/DailyLimitEditor';
import { ReadinessBadge } from '@/components/console/capabilities/ReadinessBadge';
import { SetupChecklist } from '@/components/console/capabilities/SetupChecklist';
import { TierBadges } from '@/components/console/capabilities/TierBadges';
import { formatNumber } from '@/components/console/format';
import { useI18n } from '@/i18n/LocaleProvider';

/** What a matrix row can do; the panel wires each one to the typed client. */
export interface MatrixActions {
  onToggle: (capability: CapabilityAdminDto, isEnabled: boolean) => void;
  onSaveLimit: (capability: CapabilityAdminDto, value: number) => Promise<boolean>;
  onStep: (capability: CapabilityAdminDto, step: ChecklistStepId) => void;
  onNextAction: (capability: CapabilityAdminDto, kind: NextActionKind) => void;
  onOpenGrants: (capability: CapabilityAdminDto) => void;
}

export interface CapabilityMatrixProps {
  capabilities: readonly CapabilityAdminDto[];
  /** Render cards instead of a table (narrow screens). */
  narrow: boolean;
  /** Rows whose switch is mid-write. */
  pendingIds: ReadonlySet<string>;
  /** The switch to show: the stored value, or the optimistic one while a write is in flight. */
  isEnabled: (capability: CapabilityAdminDto) => boolean;
  actions: MatrixActions;
}

interface RowProps {
  capability: CapabilityAdminDto;
  isEnabled: boolean;
  isPending: boolean;
  actions: MatrixActions;
}

function useCapabilityName(capability: CapabilityAdminDto): string {
  return pickLabel(capability.label, useI18n().locale);
}

function NameBlock({ capability }: { capability: CapabilityAdminDto }): ReactNode {
  const { t } = useI18n();
  const name = useCapabilityName(capability);
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <CapabilityIcon capabilityId={capability.id} />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-text" title={name}>
          {name}
        </p>
        <Badge tone="neutral" className="mt-0.5">
          {t(KIND_KEYS[capability.kind])}
        </Badge>
      </div>
    </div>
  );
}

function SwitchControl({ capability, isEnabled, isPending, actions }: RowProps): ReactNode {
  const { t } = useI18n();
  const name = useCapabilityName(capability);
  return (
    <Switch
      checked={isEnabled}
      pending={isPending}
      label={t('capability.matrix.switchLabel', { name })}
      onCheckedChange={(next) => {
        actions.onToggle(capability, next);
      }}
    />
  );
}

type CellProps = Pick<RowProps, 'capability' | 'actions'>;

function ReadinessCell({ capability, actions }: CellProps): ReactNode {
  return (
    <ReadinessBadge
      readiness={capability.readiness}
      onAction={(kind) => {
        actions.onNextAction(capability, kind);
      }}
    />
  );
}

function ChecklistCell({ capability, actions }: CellProps): ReactNode {
  const name = useCapabilityName(capability);
  return (
    <SetupChecklist
      checklist={buildChecklist(capability)}
      capabilityName={name}
      onStep={(step) => {
        actions.onStep(capability, step);
      }}
    />
  );
}

function TiersCell({ capability, actions }: CellProps): ReactNode {
  const name = useCapabilityName(capability);
  return (
    <TierBadges
      grants={capability.grants}
      capabilityName={name}
      onOpen={() => {
        actions.onOpenGrants(capability);
      }}
    />
  );
}

function TodayCell({ capability }: { capability: CapabilityAdminDto }): ReactNode {
  const { t } = useI18n();
  const { calls, errors } = capability.today;
  return (
    <p className="tabular text-xs leading-5 text-muted">
      <span>{t('capability.matrix.todayCalls', { count: formatNumber(calls) })}</span>
      {' · '}
      <span className={errors > 0 ? 'text-danger' : undefined}>
        {t('capability.matrix.todayErrors', { count: formatNumber(errors) })}
      </span>
    </p>
  );
}

function LimitCell({ capability, actions }: CellProps): ReactNode {
  const { t } = useI18n();
  const name = useCapabilityName(capability);
  return (
    <DailyLimitEditor
      value={capability.defaultDailyLimit}
      unitLabel={t(UNIT_KEYS[capability.quotaUnit])}
      label={t('capability.matrix.limitLabel', { name })}
      onSave={(value) => actions.onSaveLimit(capability, value)}
    />
  );
}

function MatrixTableRow(props: RowProps): ReactNode {
  const { capability, actions } = props;
  return (
    <TableRow>
      <TableCell className="min-w-[11rem]">
        <NameBlock capability={capability} />
      </TableCell>
      <TableCell>
        <SwitchControl {...props} />
      </TableCell>
      <TableCell className="min-w-[10rem] align-top">
        <ReadinessCell capability={capability} actions={actions} />
      </TableCell>
      <TableCell className="min-w-[13rem]">
        <ChecklistCell capability={capability} actions={actions} />
      </TableCell>
      <TableCell>
        <TiersCell capability={capability} actions={actions} />
      </TableCell>
      <TableCell className="whitespace-nowrap">
        <TodayCell capability={capability} />
      </TableCell>
      <TableCell>
        <LimitCell capability={capability} actions={actions} />
      </TableCell>
    </TableRow>
  );
}

function MatrixCard(props: RowProps): ReactNode {
  const { t } = useI18n();
  const { capability, actions } = props;
  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <NameBlock capability={capability} />
        <SwitchControl {...props} />
      </div>
      <ReadinessCell capability={capability} actions={actions} />
      <ChecklistCell capability={capability} actions={actions} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label-caps">{t('capability.matrix.tiers')}</span>
        <TiersCell capability={capability} actions={actions} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label-caps">{t('capability.matrix.today')}</span>
        <TodayCell capability={capability} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label-caps">{t('capability.matrix.dailyLimit')}</span>
        <LimitCell capability={capability} actions={actions} />
      </div>
    </Card>
  );
}

/**
 * The capability matrix: one row per capability with its switch, readiness, setup checklist,
 * tiers, today's traffic and the daily limit each member gets (spec 9.2). It renders a table
 * from 640 px up and a stack of cards below, so 320 px never scrolls sideways.
 */
export function CapabilityMatrix({
  capabilities,
  narrow,
  pendingIds,
  isEnabled,
  actions,
}: CapabilityMatrixProps): ReactNode {
  const { t } = useI18n();
  const rows = capabilities.map((capability) => ({
    key: capability.id,
    capability,
    isEnabled: isEnabled(capability),
    isPending: pendingIds.has(capability.id),
    actions,
  }));
  if (narrow) {
    return (
      <ul className="space-y-3" aria-label={t('capability.matrix.caption')}>
        {rows.map(({ key, ...row }) => (
          <li key={key}>
            <MatrixCard {...row} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Card flush className="overflow-hidden">
      <Table minWidth={900} caption={t('capability.matrix.caption')}>
        <TableHeader>
          <TableRow>
            <TableHead>{t('capability.matrix.capability')}</TableHead>
            <TableHead>{t('capability.matrix.switch')}</TableHead>
            <TableHead>{t('capability.matrix.readiness')}</TableHead>
            <TableHead>{t('capability.matrix.checklist')}</TableHead>
            <TableHead>{t('capability.matrix.tiers')}</TableHead>
            <TableHead>{t('capability.matrix.today')}</TableHead>
            <TableHead title={t('capability.limit.hint')}>
              {t('capability.matrix.dailyLimit')}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ key, ...row }) => (
            <MatrixTableRow key={key} {...row} />
          ))}
        </TableBody>
      </Table>
      <p className="border-t border-border px-4 py-2 text-[11px] leading-4 text-muted">
        {t('capability.limit.hint')}
      </p>
    </Card>
  );
}
