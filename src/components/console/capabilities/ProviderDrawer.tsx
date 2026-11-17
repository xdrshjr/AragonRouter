'use client';

import type { ReactNode } from 'react';
import { Network } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { Tabs } from '@/components/ui/Tabs';
import type { PresetDto, ProviderDto } from '@/components/console/capability-types';
import {
  DRAWER_SECTION_KEYS,
  KEY_STRATEGY_KEYS,
} from '@/components/console/capabilities/capability-copy';
import {
  DRAWER_SECTIONS,
  type DrawerSection,
} from '@/components/console/capabilities/capability-state';
import { ActivityTimeline } from '@/components/console/capabilities/ActivityTimeline';
import { CredentialPool } from '@/components/console/capabilities/CredentialPool';
import { ProviderSettingsForm } from '@/components/console/capabilities/ProviderSettingsForm';
import { useI18n } from '@/i18n/LocaleProvider';

export interface EgressSectionProps {
  provider: ProviderDto;
  onEdit: () => void;
}

/**
 * The egress section: where this upstream's calls leave from. Probes, polls, downloads and
 * live tests all use the same route as real traffic, so "the probe is ok" means "real traffic
 * would get through too". Editing opens the binding dialog.
 */
export function EgressSection({ provider, onEdit }: EgressSectionProps): ReactNode {
  const { t } = useI18n();
  const { egress } = provider;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral">
          {egress.mode === 'direct'
            ? t('capability.egress.direct')
            : t('capability.egress.airports', {
                count: egress.airportCount,
                strategy: t(KEY_STRATEGY_KEYS[egress.strategy]),
              })}
        </Badge>
        {egress.pinnedNodeName ? (
          <Badge tone="neutral">
            {t('capability.egress.pinned', { node: egress.pinnedNodeName })}
          </Badge>
        ) : null}
      </div>
      <p className="text-xs leading-5 text-muted">{t('capability.egress.explain')}</p>
      {egress.mode === 'airport' && !egress.allowDirectFallback ? (
        <p className="text-xs leading-5 text-muted">{t('capability.egress.noFallback')}</p>
      ) : null}
      <Button
        size="sm"
        variant="secondary"
        leftIcon={<Network size={13} aria-hidden="true" />}
        onClick={onEdit}
      >
        {t('capability.egress.edit')}
      </Button>
    </div>
  );
}

export interface ProviderDrawerProps {
  provider: ProviderDto;
  preset: PresetDto | undefined;
  presetLabel: string;
  capabilityName: string;
  section: DrawerSection;
  onSectionChange: (section: DrawerSection) => void;
  /** Open the add-credential dialog on arrival (the next step after creating an upstream). */
  autoAddCredential: boolean;
  onClose: () => void;
  /** Refetch the upstreams and the capability matrix after anything inside changed. */
  onChanged: () => void;
  onLiveTest: () => void;
  onEditEgress: () => void;
}

/**
 * The upstream drawer (spec 9.2): settings, credential pool, egress and activity in four
 * sections. It is wide on desktop and full-screen on a phone. While one of the pool's dialogs
 * is open it is the only panel that answers Escape and Tab (the shared dialog behaviour keeps
 * a stack of open panels), so closing the dialog does not also close the drawer.
 */
export function ProviderDrawer({
  provider,
  preset,
  presetLabel,
  capabilityName,
  section,
  onSectionChange,
  autoAddCredential,
  onClose,
  onChanged,
  onLiveTest,
  onEditEgress,
}: ProviderDrawerProps): ReactNode {
  const { t } = useI18n();
  return (
    <Drawer
      open
      onClose={onClose}
      className="sm:w-[45rem]"
      title={provider.name}
      description={`${presetLabel} · ${capabilityName}`}
    >
      <div className="space-y-4">
        <Tabs
          variant="underline"
          label={t('capability.drawer.sections')}
          value={section}
          onChange={onSectionChange}
          items={DRAWER_SECTIONS.map((value) => ({
            value,
            label: t(DRAWER_SECTION_KEYS[value]),
          }))}
        />
        {section === 'settings' ? (
          <ProviderSettingsForm provider={provider} preset={preset} onSaved={onChanged} />
        ) : null}
        {section === 'credentials' ? (
          <CredentialPool
            provider={provider}
            autoAdd={autoAddCredential}
            onPoolChanged={onChanged}
            onLiveTest={onLiveTest}
          />
        ) : null}
        {section === 'egress' ? <EgressSection provider={provider} onEdit={onEditEgress} /> : null}
        {section === 'activity' ? (
          <ActivityTimeline source={{ endpoint: 'provider', providerId: provider.id }} kind="" />
        ) : null}
      </div>
    </Drawer>
  );
}
