'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Card } from '@/components/ui/Card';
import { Select } from '@/components/ui/Select';
import {
  CAPABILITY_IDS,
  type CapabilityAdminDto,
  type ProviderDto,
} from '@/components/console/capability-types';
import {
  firstCapabilityNeedingAttention,
  sortProviders,
  type ActivitySource,
} from '@/components/console/capabilities/capability-state';
import { EVENT_KIND_KEYS, pickLabel } from '@/components/console/capabilities/capability-copy';
import { ActivityTimeline } from '@/components/console/capabilities/ActivityTimeline';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ActivityTabProps {
  capabilities: readonly CapabilityAdminDto[];
  providers: readonly ProviderDto[];
}

/**
 * The upstream filter's value for "only what belongs to no upstream". An upstream id is a
 * UUID, so the marker cannot collide with a real option.
 */
const CAPABILITY_LEVEL_VALUE = '@capability';

/** The source a (capability, upstream filter) pair reads. */
function sourceOf(capabilityId: CapabilityAdminDto['id'], upstream: string): ActivitySource {
  if (upstream === CAPABILITY_LEVEL_VALUE) {
    return { endpoint: 'capability', capabilityId, isCapabilityLevelOnly: true };
  }
  return { endpoint: 'capability', capabilityId, providerId: upstream || undefined };
}

interface FiltersProps {
  capabilities: readonly CapabilityAdminDto[];
  providers: readonly ProviderDto[];
  capabilityId: CapabilityAdminDto['id'];
  upstream: string;
  kind: string;
  onCapabilityChange: (id: CapabilityAdminDto['id']) => void;
  onUpstreamChange: (value: string) => void;
  onKindChange: (kind: string) => void;
}

/** The capability, upstream and event-type filters of the timeline. */
function ActivityFilters({
  capabilities,
  providers,
  capabilityId,
  upstream,
  kind,
  onCapabilityChange,
  onUpstreamChange,
  onKindChange,
}: FiltersProps): ReactNode {
  const { t, locale } = useI18n();
  const capabilityOptions = CAPABILITY_IDS.map((id) => {
    const found = capabilities.find((capability) => capability.id === id);
    return { value: id, label: found ? pickLabel(found.label, locale) : id };
  });
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="w-full sm:w-56">
        <Select
          aria-label={t('capability.activity.filterCapability')}
          value={capabilityId}
          options={capabilityOptions}
          onChange={(event) => {
            onCapabilityChange(event.target.value as CapabilityAdminDto['id']);
          }}
        />
      </div>
      <div className="w-full sm:w-64">
        <Select
          aria-label={t('capability.activity.filterProvider')}
          value={upstream}
          options={[
            { value: '', label: t('capability.activity.allProviders') },
            { value: CAPABILITY_LEVEL_VALUE, label: t('capability.activity.capabilityOnly') },
            ...providers.map((provider) => ({ value: provider.id, label: provider.name })),
          ]}
          onChange={(event) => {
            onUpstreamChange(event.target.value);
          }}
        />
      </div>
      <div className="w-full sm:w-56">
        <Select
          aria-label={t('capability.activity.filterKind')}
          value={kind}
          options={[
            { value: '', label: t('capability.activity.allKinds') },
            ...Object.entries(EVENT_KIND_KEYS).map(([value, key]) => ({ value, label: t(key) })),
          ]}
          onChange={(event) => {
            onKindChange(event.target.value);
          }}
        />
      </div>
    </div>
  );
}

/**
 * The activity tab: everything that happened to one capability, newest first. Pick the
 * capability, then optionally one upstream or only the capability-level changes (who switched
 * it off, who changed a tier or a quota); the timeline also keeps the history of upstreams
 * that were deleted. It is the first place to look when a capability turns amber.
 */
export function ActivityTab({ capabilities, providers }: ActivityTabProps): ReactNode {
  const [capabilityId, setCapabilityId] = useState<CapabilityAdminDto['id']>(() =>
    firstCapabilityNeedingAttention(capabilities),
  );
  const [upstream, setUpstream] = useState('');
  const [kind, setKind] = useState('');
  const ofCapability = useMemo(
    () => sortProviders(providers.filter((provider) => provider.capabilityId === capabilityId)),
    [providers, capabilityId],
  );
  const names = useMemo(
    () => new Map(ofCapability.map((provider) => [provider.id, provider.name])),
    [ofCapability],
  );
  const source = useMemo(() => sourceOf(capabilityId, upstream), [capabilityId, upstream]);

  return (
    <div className="space-y-4">
      <ActivityFilters
        capabilities={capabilities}
        providers={ofCapability}
        capabilityId={capabilityId}
        upstream={upstream}
        kind={kind}
        onCapabilityChange={(id) => {
          setCapabilityId(id);
          setUpstream('');
        }}
        onUpstreamChange={setUpstream}
        onKindChange={setKind}
      />
      <Card>
        <ActivityTimeline source={source} kind={kind} providerNames={names} />
      </Card>
    </div>
  );
}
