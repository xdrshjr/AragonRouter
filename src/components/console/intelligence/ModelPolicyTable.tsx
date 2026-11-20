'use client';

import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { FEATURE_KEYS } from '@/components/console/intelligence/intelligence-copy';
import {
  AGENT_FEATURES,
  type AgentFeature,
  type FastModelOptions,
  type ModelRow,
} from '@/components/console/intelligence/intelligence-types';
import {
  describeTarget,
  modelState,
  needsFastModelHint,
  pendingKey,
} from '@/components/console/intelligence/intelligence-view';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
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
import { useI18n } from '@/i18n/LocaleProvider';

export interface ModelPolicyTableProps {
  rows: readonly ModelRow[];
  selected: ReadonlySet<string>;
  pending: ReadonlySet<string>;
  hasFastModel: boolean;
  fastOptions: FastModelOptions | null;
  narrow: boolean;
  onToggleRow: (modelId: string) => void;
  onToggleAll: () => void;
  onSwitch: (modelId: string, feature: AgentFeature, value: boolean) => void;
  onOpen: (modelId: string) => void;
  onCleanup: (modelId: string) => void;
  onGoToFastModel: () => void;
  /** Lower-cased ids of models a compatibility check found an upstream refusing. */
  refused?: ReadonlySet<string>;
}

/** The catalog models and routes with their three inline switches. */
export function ModelPolicyTable(props: ModelPolicyTableProps): ReactNode {
  return props.narrow ? <ModelCards {...props} /> : <ModelRows {...props} />;
}

function RowBadges({ row, isRefused }: { row: ModelRow; isRefused: boolean }): ReactNode {
  const { t } = useI18n();
  const state = modelState(row);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Badge size="sm" tone="neutral">
        {row.kind === 'route' ? t('intelligence.models.kindRoute') : t('intelligence.models.kindModel')}
      </Badge>
      {state === 'unset' ? (
        <>
          <Badge size="sm" tone="info">
            {t('intelligence.models.unset')}
          </Badge>
          <Badge size="sm" tone="neutral">
            {row.reflection || row.gene || row.memory
              ? t('intelligence.models.defaultOn')
              : t('intelligence.models.defaultOff')}
          </Badge>
        </>
      ) : null}
      {row.orphan ? (
        <Badge size="sm" tone="warning">
          {t('intelligence.models.orphan')}
        </Badge>
      ) : null}
      {row.placement ? (
        <Badge size="sm" tone="info">
          {t('intelligence.models.placementBadge', {
            placement: t(`intelligence.placement.${row.placement}`),
          })}
        </Badge>
      ) : null}
      {isRefused ? (
        <Badge size="sm" tone="warning">
          {t('intelligence.probe.rowRefused')}
        </Badge>
      ) : null}
    </span>
  );
}

function FeatureSwitch({
  row,
  feature,
  pending,
  onSwitch,
}: {
  row: ModelRow;
  feature: AgentFeature;
  pending: boolean;
  onSwitch: ModelPolicyTableProps['onSwitch'];
}): ReactNode {
  const { t } = useI18n();
  const name = t('intelligence.models.switchAria', {
    model: row.modelId,
    feature: t(FEATURE_KEYS[feature]),
  });
  return (
    <Switch
      size="sm"
      label={name}
      checked={row[feature]}
      pending={pending}
      disabled={row.orphan}
      onCheckedChange={(value) => {
        onSwitch(row.modelId, feature, value);
      }}
    />
  );
}

function FastCell({ row, options }: { row: ModelRow; options: FastModelOptions | null }): ReactNode {
  const { t } = useI18n();
  const label = describeTarget(row.fastOverride, options);
  return (
    <span className="text-xs text-muted">
      {label ? t('intelligence.models.overrideLabel', { label }) : t('intelligence.models.inherit')}
    </span>
  );
}

function NoFastHint({ onGo }: { onGo: () => void }): ReactNode {
  const { t } = useI18n();
  return (
    <p className="mt-1 text-[11px] leading-4 text-warning">
      {t('intelligence.models.noFastHint')}{' '}
      <button type="button" onClick={onGo} className="underline underline-offset-2">
        {t('intelligence.models.noFastLink')}
      </button>
    </p>
  );
}

function ModelRows(props: ModelPolicyTableProps): ReactNode {
  const { t } = useI18n();
  const allSelected = props.rows.length > 0 && props.rows.every((row) => props.selected.has(row.modelId));
  const someSelected = props.rows.some((row) => props.selected.has(row.modelId));
  return (
    <Table minWidth={720} caption={t('intelligence.tabs.models')}>
      <TableHeader>
        <TableRow>
          <TableHead className="w-10">
            <Checkbox
              label={t('intelligence.models.selectAll')}
              checked={allSelected}
              indeterminate={!allSelected && someSelected}
              onCheckedChange={props.onToggleAll}
            />
          </TableHead>
          <TableHead>{t('intelligence.models.colModel')}</TableHead>
          {AGENT_FEATURES.map((feature) => (
            <TableHead key={feature}>{t(FEATURE_KEYS[feature])}</TableHead>
          ))}
          <TableHead>{t('intelligence.models.colFast')}</TableHead>
          <TableHead className="w-10" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {props.rows.map((row) => (
          <TableRow key={row.modelId} hover>
            <TableCell>
              <Checkbox
                label={t('intelligence.models.selectRow', { model: row.modelId })}
                checked={props.selected.has(row.modelId)}
                onCheckedChange={() => {
                  props.onToggleRow(row.modelId);
                }}
              />
            </TableCell>
            <TableCell>
              <button
                type="button"
                aria-label={t('intelligence.models.openRow', { model: row.modelId })}
                onClick={() => {
                  props.onOpen(row.modelId);
                }}
                className="block max-w-[260px] truncate text-left font-mono text-sm text-text hover:underline"
              >
                {row.modelId}
              </button>
              <div className="mt-1">
                <RowBadges row={row} isRefused={props.refused?.has(row.modelId.toLowerCase()) === true} />
              </div>
              {needsFastModelHint(row, props.hasFastModel) ? (
                <NoFastHint onGo={props.onGoToFastModel} />
              ) : null}
            </TableCell>
            {AGENT_FEATURES.map((feature) => (
              <TableCell key={feature}>
                <FeatureSwitch
                  row={row}
                  feature={feature}
                  pending={props.pending.has(pendingKey(row.modelId, feature))}
                  onSwitch={props.onSwitch}
                />
              </TableCell>
            ))}
            <TableCell>
              <FastCell row={row} options={props.fastOptions} />
            </TableCell>
            <TableCell>
              {row.orphan ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    props.onCleanup(row.modelId);
                  }}
                >
                  {t('intelligence.models.cleanup')}
                </Button>
              ) : (
                <ChevronRight size={14} className="text-muted" aria-hidden="true" />
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ModelCards(props: ModelPolicyTableProps): ReactNode {
  const { t } = useI18n();
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
      {props.rows.map((row) => (
        <li key={row.modelId} className="space-y-3 p-3">
          <div className="flex items-start gap-2.5">
            <Checkbox
              label={t('intelligence.models.selectRow', { model: row.modelId })}
              checked={props.selected.has(row.modelId)}
              onCheckedChange={() => {
                props.onToggleRow(row.modelId);
              }}
            />
            <div className="min-w-0 flex-1">
              <button
                type="button"
                aria-label={t('intelligence.models.openRow', { model: row.modelId })}
                onClick={() => {
                  props.onOpen(row.modelId);
                }}
                className="block max-w-full truncate text-left font-mono text-sm text-text"
              >
                {row.modelId}
              </button>
              <div className="mt-1">
                <RowBadges row={row} isRefused={props.refused?.has(row.modelId.toLowerCase()) === true} />
              </div>
            </div>
            {row.orphan ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  props.onCleanup(row.modelId);
                }}
              >
                {t('intelligence.models.cleanup')}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {AGENT_FEATURES.map((feature) => (
              <span key={feature} className="flex items-center gap-2 text-xs text-muted">
                <FeatureSwitch
                  row={row}
                  feature={feature}
                  pending={props.pending.has(pendingKey(row.modelId, feature))}
                  onSwitch={props.onSwitch}
                />
                {t(FEATURE_KEYS[feature])}
              </span>
            ))}
          </div>
          {needsFastModelHint(row, props.hasFastModel) ? (
            <NoFastHint onGo={props.onGoToFastModel} />
          ) : null}
        </li>
      ))}
    </ul>
  );
}
