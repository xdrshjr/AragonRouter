'use client';

import type { ReactNode } from 'react';
import { Plug, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { cn } from '@/components/ui/cn';
import type {
  CapabilityAdminDto,
  CapabilityId,
  PresetDto,
  ProviderDto,
} from '@/components/console/capability-types';
import { CAPABILITY_IDS } from '@/components/console/capability-types';
import {
  filterProviders,
  reorderTarget,
} from '@/components/console/capabilities/capability-state';
import { pickLabel } from '@/components/console/capabilities/capability-copy';
import {
  ProviderCard,
  type ProviderCardActions,
} from '@/components/console/capabilities/ProviderCard';
import { useI18n } from '@/i18n/LocaleProvider';

export type ProviderListActions = ProviderCardActions & {
  onCreate: (capabilityId: CapabilityId | null) => void;
};

export interface ProviderListProps {
  capabilities: readonly CapabilityAdminDto[];
  providers: readonly ProviderDto[];
  presets: readonly PresetDto[];
  filter: CapabilityId | 'all';
  onFilterChange: (filter: CapabilityId | 'all') => void;
  now: number;
  /** Upstreams with a write in flight. */
  pendingIds: ReadonlySet<string>;
  actions: ProviderListActions;
}

interface FilterChipsProps {
  capabilities: readonly CapabilityAdminDto[];
  filter: CapabilityId | 'all';
  onChange: (filter: CapabilityId | 'all') => void;
}

function FilterChips({ capabilities, filter, onChange }: FilterChipsProps): ReactNode {
  const { t, locale } = useI18n();
  const chips: Array<{ value: CapabilityId | 'all'; label: string }> = [
    { value: 'all', label: t('capability.providers.filterAll') },
    ...CAPABILITY_IDS.map((id) => {
      const found = capabilities.find((capability) => capability.id === id);
      return { value: id, label: found ? pickLabel(found.label, locale) : id };
    }),
  ];
  return (
    <div
      role="group"
      aria-label={t('capability.providers.filterLabel')}
      className="flex flex-wrap gap-1.5"
    >
      {chips.map((chip) => (
        <button
          key={chip.value}
          type="button"
          aria-pressed={chip.value === filter}
          onClick={() => {
            onChange(chip.value);
          }}
          className={cn(
            'inline-flex h-7 items-center rounded-md border px-2.5 text-xs font-medium',
            'transition-colors duration-150 ease-console',
            'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
            'focus-visible:outline-brand',
            chip.value === filter
              ? 'border-brand/50 bg-[color:var(--brand-soft)] text-text'
              : 'border-border-strong bg-surface-2 text-muted hover:text-text',
          )}
        >
          {chip.label}
        </button>
      ))}
    </div>
  );
}

interface GroupProps {
  capabilityId: CapabilityId;
  members: readonly ProviderDto[];
  capabilities: readonly CapabilityAdminDto[];
  presets: readonly PresetDto[];
  now: number;
  pendingIds: ReadonlySet<string>;
  actions: ProviderCardActions;
}

/** The upstreams of one capability in failover order, each with its move arrows. */
function ProviderGroup({
  capabilityId,
  members,
  capabilities,
  presets,
  now,
  pendingIds,
  actions,
}: GroupProps): ReactNode {
  const { t, locale } = useI18n();
  const capability = capabilities.find((candidate) => candidate.id === capabilityId);
  const name = capability ? pickLabel(capability.label, locale) : capabilityId;
  const presetLabelOf = (presetId: string): string => {
    const preset = presets.find((candidate) => candidate.id === presetId);
    return preset ? pickLabel(preset.label, locale) : presetId;
  };
  return (
    <section aria-label={name} className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold text-text">{name}</h3>
        <p className="text-xs text-muted">{t('capability.providers.orderHint')}</p>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {members.map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            presetLabel={presetLabelOf(provider.preset)}
            now={now}
            canMoveUp={reorderTarget(members, provider.id, -1) !== null}
            canMoveDown={reorderTarget(members, provider.id, 1) !== null}
            isPending={pendingIds.has(provider.id)}
            actions={actions}
          />
        ))}
      </div>
    </section>
  );
}

/** An empty list never says "nothing here": it names the next step and offers the button. */
function EmptyProviders({ onCreate }: { onCreate: () => void }): ReactNode {
  const { t } = useI18n();
  return (
    <EmptyState
      icon={<Plug size={18} />}
      title={t('capability.providers.emptyTitle')}
      description={t('capability.providers.emptyBody')}
      action={
        <Button variant="primary" size="sm" onClick={onCreate}>
          {t('capability.providers.emptyAction')}
        </Button>
      }
    />
  );
}

/**
 * The upstream tab: a capability filter, the "new upstream" button and the upstream cards,
 * grouped by capability in failover order (the arrows move a card inside its group). An empty
 * list never says "nothing here": it names the next step and offers the button for it.
 */
export function ProviderList({
  capabilities,
  providers,
  presets,
  filter,
  onFilterChange,
  now,
  pendingIds,
  actions,
}: ProviderListProps): ReactNode {
  const { t } = useI18n();
  const shown = filterProviders(providers, filter);
  const groups = CAPABILITY_IDS.map((id) => ({
    id,
    members: shown.filter((provider) => provider.capabilityId === id),
  })).filter((group) => group.members.length > 0);
  const create = (): void => {
    actions.onCreate(filter === 'all' ? null : filter);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FilterChips capabilities={capabilities} filter={filter} onChange={onFilterChange} />
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus size={14} aria-hidden="true" />}
          onClick={create}
        >
          {t('capability.providers.add')}
        </Button>
      </div>
      {groups.length === 0 ? <EmptyProviders onCreate={create} /> : null}
      {groups.map((group) => (
        <ProviderGroup
          key={group.id}
          capabilityId={group.id}
          members={group.members}
          capabilities={capabilities}
          presets={presets}
          now={now}
          pendingIds={pendingIds}
          actions={actions}
        />
      ))}
    </div>
  );
}
