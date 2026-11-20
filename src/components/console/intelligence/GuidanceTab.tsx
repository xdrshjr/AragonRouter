'use client';

import { Plus, Sparkles } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { listAgentModels } from '@/components/console/api';
import { GuidanceDrawer } from '@/components/console/intelligence/GuidanceDrawer';
import { GuidanceDryRun } from '@/components/console/intelligence/GuidanceDryRun';
import { GuidanceSettingsCard } from '@/components/console/intelligence/GuidanceSettingsCard';
import { GuidanceTable } from '@/components/console/intelligence/GuidanceTable';
import { GuidanceTransfer } from '@/components/console/intelligence/GuidanceTransfer';
import type { GuidanceItem } from '@/components/console/intelligence/guidance-types';
import type {
  AgentConfigView,
  SaveConfig,
} from '@/components/console/intelligence/intelligence-types';
import { type GuidanceFilter } from '@/components/console/intelligence/guidance-view';
import {
  useGuidance,
  type GuidanceController,
} from '@/components/console/intelligence/use-guidance';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GuidanceTabProps {
  config: AgentConfigView;
  onSave: SaveConfig;
}

type Editing = { kind: 'none' } | { kind: 'new' } | { kind: 'edit'; item: GuidanceItem };

interface FilterSelectProps {
  value: GuidanceFilter;
  onChange: (filter: GuidanceFilter) => void;
}

function FilterSelect({ value, onChange }: FilterSelectProps): ReactNode {
  const { t } = useI18n();
  return (
    <Select
      aria-label={t('intelligence.guidance.filterLabel')}
      value={value}
      options={[
        { value: 'all', label: t('intelligence.guidance.filterAll') },
        { value: 'drafts', label: t('intelligence.guidance.filterDrafts') },
      ]}
      onChange={(event) => {
        onChange(event.target.value === 'drafts' ? 'drafts' : 'all');
      }}
      block={false}
    />
  );
}

interface ToolbarProps {
  count: number;
  cap: number;
  filter: GuidanceFilter;
  onFilter: (filter: GuidanceFilter) => void;
  onNew: () => void;
  onDryRun: () => void;
  onImported: () => void;
}

function Toolbar(props: ToolbarProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <FilterSelect value={props.filter} onChange={props.onFilter} />
        <span className="text-xs text-muted tabular">
          {t('intelligence.guidance.count', { count: props.count, cap: props.cap })}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" leftIcon={<Sparkles size={14} aria-hidden="true" />} onClick={props.onDryRun}>
          {t('intelligence.guidance.dryRun')}
        </Button>
        <GuidanceTransfer onImported={props.onImported} />
        <Button size="sm" leftIcon={<Plus size={14} aria-hidden="true" />} onClick={props.onNew}>
          {t('intelligence.guidance.new')}
        </Button>
      </div>
    </div>
  );
}

function EntryList({ guidance, budgetUnits, onOpen, onNew }: {
  guidance: GuidanceController;
  budgetUnits: number;
  onOpen: (item: GuidanceItem) => void;
  onNew: () => void;
}): ReactNode {
  const { t } = useI18n();
  if (guidance.items.length === 0) {
    return (
      <EmptyState
        title={t('intelligence.guidance.emptyTitle')}
        description={t('intelligence.guidance.emptyBody')}
        action={
          <Button size="sm" onClick={onNew}>
            {t('intelligence.guidance.new')}
          </Button>
        }
      />
    );
  }
  if (guidance.visible.length === 0) {
    return <EmptyState compact title={t('intelligence.guidance.emptyDrafts')} />;
  }
  return (
    <GuidanceTable
      items={guidance.visible}
      budgetUnits={budgetUnits}
      pending={guidance.pending}
      onOpen={onOpen}
      onToggle={(item, enabled) => {
        void guidance.setEnabled(item, enabled);
      }}
    />
  );
}

/**
 * The organization guidance tab: delivery settings, the entries and the three tools around
 * them (dry run, export, import). Entries are written one at a time through the drawer.
 */
export function GuidanceTab({ config, onSave }: GuidanceTabProps): ReactNode {
  const { t } = useI18n();
  const guidance = useGuidance();
  const models = useAdminQuery(listAgentModels, []);
  const [editing, setEditing] = useState<Editing>({ kind: 'none' });
  const [dryRunOpen, setDryRunOpen] = useState(false);
  const modelIds = (models.data ?? []).map((row) => row.modelId);

  if (guidance.query.loading) return <LoadingBlock label={t('common.state.loading')} />;
  if (guidance.query.error && !guidance.query.data) {
    return (
      <ErrorState
        title={t('intelligence.guidance.loadFailed')}
        message={guidance.query.error.message}
        action={
          <Button size="sm" variant="secondary" onClick={guidance.refresh}>
            {t('intelligence.page.retry')}
          </Button>
        }
      />
    );
  }
  const budgetUnits = config.guidance.budgetUnits;
  const editingItem = editing.kind === 'edit' ? editing.item : null;
  return (
    <div className="space-y-4">
      <h2 className="sr-only">{t('intelligence.guidance.title')}</h2>
      <p className="text-xs leading-5 text-muted">{t('intelligence.guidance.description')}</p>
      <p role="note" className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-xs leading-5 text-warning">
        {t('intelligence.guidance.notice')}
      </p>
      <GuidanceSettingsCard config={config} onSave={onSave} onSaved={guidance.refresh} />
      <Toolbar
        count={guidance.items.length}
        cap={guidance.query.data?.cap ?? 100}
        filter={guidance.filter}
        onFilter={guidance.setFilter}
        onNew={() => { setEditing({ kind: 'new' }); }}
        onDryRun={() => { setDryRunOpen(true); }}
        onImported={() => {
          guidance.setFilter('drafts');
          guidance.refresh();
        }}
      />
      <EntryList
        guidance={guidance}
        budgetUnits={budgetUnits}
        onOpen={(item) => { setEditing({ kind: 'edit', item }); }}
        onNew={() => { setEditing({ kind: 'new' }); }}
      />
      <GuidanceDrawer
        open={editing.kind !== 'none'}
        item={editingItem}
        modelIds={modelIds}
        budgetUnits={budgetUnits}
        onClose={() => { setEditing({ kind: 'none' }); }}
        onSave={guidance.save}
        onDelete={guidance.remove}
      />
      <GuidanceDryRun open={dryRunOpen} modelIds={modelIds} onClose={() => { setDryRunOpen(false); }} />
    </div>
  );
}
