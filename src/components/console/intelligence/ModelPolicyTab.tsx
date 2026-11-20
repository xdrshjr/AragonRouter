'use client';

import { Search } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  getFastModelOptions,
  listAgentModels,
  patchAgentModels,
  putAgentModel,
} from '@/components/console/api';
import { BatchProbeBar } from '@/components/console/intelligence/BatchProbeBar';
import { ModelPolicyDrawer } from '@/components/console/intelligence/ModelPolicyDrawer';
import { ModelPolicyTable } from '@/components/console/intelligence/ModelPolicyTable';
import type {
  AgentFeature,
  FastModelOptions,
  ModelPolicyInput,
  ModelRow,
} from '@/components/console/intelligence/intelligence-types';
import {
  PRESET_SWITCHES,
  filterModelRows,
  pendingKey,
  restoreRows,
  revertFeature,
  toggleAll,
  toggleId,
  withFeature,
  withPreset,
  withoutRow,
  type ModelFilter,
  type ModelKind,
  type ModelPreset,
  type ModelStateFilter,
} from '@/components/console/intelligence/intelligence-view';
import { batchCandidates, hasRefusal } from '@/components/console/intelligence/probe-view';
import { useIntelligenceToasts } from '@/components/console/intelligence/use-intelligence-toast';
import { useProbeReports } from '@/components/console/intelligence/use-probe-reports';
import { useCardLayout } from '@/components/console/capabilities/use-card-layout';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ModelPolicyTabProps {
  hasFastModel: boolean;
  inheritedEvery: number;
  onGoToFastModel: () => void;
}

const PRESETS: readonly ModelPreset[] = ['off', 'light', 'full'];

/** The core configuration surface: which public models get which augmentation. */
export function ModelPolicyTab(props: ModelPolicyTabProps): ReactNode {
  const { t } = useI18n();
  const query = useAdminQuery(listAgentModels, []);
  const options = useAdminQuery(getFastModelOptions, []);
  const [rows, setRows] = useState<ModelRow[]>([]);
  useEffect(() => {
    if (query.data) setRows(query.data);
  }, [query.data]);

  if (query.loading) return <LoadingBlock label={t('common.state.loading')} />;
  if (query.error && !query.data) {
    return (
      <ErrorState
        title={t('intelligence.models.loadFailed')}
        message={query.error.message}
        action={
          <Button size="sm" variant="secondary" onClick={query.refresh}>
            {t('intelligence.page.retry')}
          </Button>
        }
      />
    );
  }
  return (
    <ModelWorkbench
      {...props}
      rows={rows}
      setRows={setRows}
      fastOptions={options.data}
      refresh={query.refresh}
    />
  );
}

interface WorkbenchProps extends ModelPolicyTabProps {
  rows: ModelRow[];
  setRows: React.Dispatch<React.SetStateAction<ModelRow[]>>;
  fastOptions: FastModelOptions | null;
  refresh: () => void;
}

/** Optimistic writes: show the change, send it, and put the old value back if it fails. */
function useModelWrites({ rows, setRows, refresh }: Pick<WorkbenchProps, 'rows' | 'setRows' | 'refresh'>) {
  const toasts = useIntelligenceToasts();
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const mark = useCallback((keys: readonly string[], on: boolean) => {
    setPending((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) next.add(key);
        else next.delete(key);
      }
      return next;
    });
  }, []);

  const setSwitch = useCallback(
    async (modelId: string, feature: AgentFeature, value: boolean): Promise<void> => {
      const before = rows.find((row) => row.modelId === modelId);
      const key = pendingKey(modelId, feature);
      setRows((current) => withFeature(current, modelId, feature, value));
      mark([key], true);
      try {
        await putAgentModel({ modelId, [feature]: value });
      } catch (cause) {
        setRows((current) => revertFeature(current, before, feature));
        toasts.failure(cause, 'intelligence.models.saveFailed', { model: modelId });
      } finally {
        mark([key], false);
      }
    },
    [mark, rows, setRows, toasts],
  );

  const applyPreset = useCallback(
    async (ids: ReadonlySet<string>, preset: ModelPreset): Promise<void> => {
      const before = rows;
      setRows((current) => withPreset(current, ids, preset));
      try {
        const count = await patchAgentModels([...ids], PRESET_SWITCHES[preset]);
        toasts.success('intelligence.models.bulkDone', { count });
        refresh();
      } catch (cause) {
        setRows((current) => restoreRows(current, before, ids));
        toasts.failure(cause, 'intelligence.models.bulkFailed');
      }
    },
    [refresh, rows, setRows, toasts],
  );

  const savePolicy = useCallback(
    async (input: ModelPolicyInput): Promise<boolean> => {
      try {
        await putAgentModel(input);
        toasts.success('intelligence.drawer.saved');
        refresh();
        return true;
      } catch (cause) {
        toasts.failure(cause, 'intelligence.drawer.saveFailed');
        return false;
      }
    },
    [refresh, toasts],
  );

  const restore = useCallback(
    async (modelId: string, orphan: boolean): Promise<boolean> => {
      try {
        await putAgentModel({ modelId, inherit: true });
        if (orphan) {
          setRows((current) => withoutRow(current, modelId));
          toasts.success('intelligence.models.cleanupDone', { model: modelId });
        } else {
          toasts.success('intelligence.drawer.restored');
          refresh();
        }
        return true;
      } catch (cause) {
        toasts.failure(cause, 'intelligence.drawer.saveFailed');
        return false;
      }
    },
    [refresh, setRows, toasts],
  );

  return { pending, setSwitch, applyPreset, savePolicy, restore };
}

function ModelWorkbench(props: WorkbenchProps): ReactNode {
  const { t } = useI18n();
  const narrow = useCardLayout();
  const writes = useModelWrites(props);
  const probes = useProbeReports(props.refresh);
  const [filter, setFilter] = useState<ModelFilter>({ query: '', state: 'all', kind: 'all' });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);

  const visible = filterModelRows(props.rows, filter);
  const open = props.rows.find((row) => row.modelId === openId) ?? null;
  const refused = new Set(
    props.rows
      .filter((row) => hasRefusal(probes.reports.get(row.modelId.toLowerCase())))
      .map((row) => row.modelId.toLowerCase()),
  );

  return (
    <div className="space-y-3">
      <FilterBar filter={filter} onChange={setFilter} shown={visible.length} total={props.rows.length} />
      <BatchProbeBar candidates={batchCandidates(props.rows)} batch={probes.batch} />
      {selected.size > 0 ? (
        <BulkBar
          count={selected.size}
          onPreset={(preset) => {
            void writes.applyPreset(selected, preset);
          }}
        />
      ) : null}
      {visible.length === 0 ? (
        <EmptyState
          title={props.rows.length === 0 ? t('intelligence.models.emptyTitle') : t('intelligence.models.emptyFiltered')}
          description={props.rows.length === 0 ? t('intelligence.models.emptyDescription') : undefined}
        />
      ) : (
        <ModelPolicyTable
          rows={visible}
          selected={selected}
          pending={writes.pending}
          hasFastModel={props.hasFastModel}
          fastOptions={props.fastOptions}
          narrow={narrow}
          onToggleRow={(id) => {
            setSelected((current) => toggleId(current, id));
          }}
          onToggleAll={() => {
            setSelected((current) => toggleAll(current, visible));
          }}
          onSwitch={(id, feature, value) => {
            void writes.setSwitch(id, feature, value);
          }}
          onOpen={setOpenId}
          onCleanup={(id) => {
            void writes.restore(id, true);
          }}
          onGoToFastModel={props.onGoToFastModel}
          refused={refused}
        />
      )}
      <ModelPolicyDrawer
        row={open}
        options={props.fastOptions}
        inheritedEvery={props.inheritedEvery}
        hasFastModel={props.hasFastModel}
        onClose={() => {
          setOpenId(null);
        }}
        onSave={writes.savePolicy}
        onRestore={(id) => writes.restore(id, false)}
        probeReport={open ? (probes.reports.get(open.modelId.toLowerCase()) ?? null) : null}
        onProbeReport={probes.record}
        onApplyPlacement={probes.applyPlacement}
      />
    </div>
  );
}

interface FilterBarProps {
  filter: ModelFilter;
  onChange: (filter: ModelFilter) => void;
  shown: number;
  total: number;
}

function FilterBar({ filter, onChange, shown, total }: FilterBarProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-[180px] flex-1 sm:max-w-xs">
        <Input
          aria-label={t('intelligence.models.search')}
          placeholder={t('intelligence.models.search')}
          leading={<Search size={13} aria-hidden="true" />}
          value={filter.query}
          onChange={(event) => {
            onChange({ ...filter, query: event.target.value });
          }}
        />
      </div>
      <Select
        aria-label={t('intelligence.models.filterState')}
        value={filter.state}
        options={[
          { value: 'all', label: t('intelligence.models.stateAll') },
          { value: 'on', label: t('intelligence.models.stateOn') },
          { value: 'off', label: t('intelligence.models.stateOff') },
          { value: 'unset', label: t('intelligence.models.stateUnset') },
        ]}
        onChange={(event) => {
          onChange({ ...filter, state: event.target.value as ModelStateFilter });
        }}
      />
      <Select
        aria-label={t('intelligence.models.filterKind')}
        value={filter.kind}
        options={[
          { value: 'all', label: t('intelligence.models.kindAll') },
          { value: 'model', label: t('intelligence.models.kindModel') },
          { value: 'route', label: t('intelligence.models.kindRoute') },
        ]}
        onChange={(event) => {
          onChange({ ...filter, kind: event.target.value as ModelKind });
        }}
      />
      <span className="tabular ml-auto text-xs text-muted">
        {t('intelligence.models.countLine', { shown, total })}
      </span>
    </div>
  );
}

function BulkBar({ count, onPreset }: { count: number; onPreset: (preset: ModelPreset) => void }): ReactNode {
  const { t } = useI18n();
  const labels: Record<ModelPreset, string> = {
    off: t('intelligence.models.presetOff'),
    light: t('intelligence.models.presetLight'),
    full: t('intelligence.models.presetFull'),
  };
  return (
    <div
      role="group"
      aria-label={t('intelligence.models.bulkLabel')}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface-2 px-3 py-2"
    >
      <span className="tabular text-xs font-medium text-text">
        {t('intelligence.models.selected', { count })}
      </span>
      {PRESETS.map((preset) => (
        <Button
          key={preset}
          size="sm"
          variant="secondary"
          onClick={() => {
            onPreset(preset);
          }}
        >
          {labels[preset]}
        </Button>
      ))}
    </div>
  );
}
