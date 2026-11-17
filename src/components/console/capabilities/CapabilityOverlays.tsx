'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { useToast } from '@/components/ui/Toast';
import {
  getCapabilityProvider,
  getCapabilityProviderEgress,
  putCapabilityProviderEgress,
} from '@/components/console/api';
import { ProviderEgressDialog } from '@/components/console/airports/ProviderEgressDialog';
import type {
  CapabilityAdminDto,
  PresetDto,
  ProviderDto,
} from '@/components/console/capability-types';
import { pickLabel } from '@/components/console/capabilities/capability-copy';
import type { Overlay } from '@/components/console/capabilities/capability-flow';
import type { DrawerSection } from '@/components/console/capabilities/capability-state';
import { DeleteProviderDialog } from '@/components/console/capabilities/DeleteProviderDialog';
import { GrantsDialog } from '@/components/console/capabilities/GrantsDialog';
import { LiveTestDialog } from '@/components/console/capabilities/LiveTestDialog';
import { ProbeDialog } from '@/components/console/capabilities/ProbeDialog';
import { ProviderDrawer } from '@/components/console/capabilities/ProviderDrawer';
import { ProviderFormDialog } from '@/components/console/capabilities/ProviderFormDialog';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface CapabilityOverlaysProps {
  overlay: Overlay | null;
  capabilities: readonly CapabilityAdminDto[];
  providers: readonly ProviderDto[];
  presets: readonly PresetDto[];
  onOverlayChange: (overlay: Overlay | null) => void;
  /** Refetch the matrix and the upstream list. */
  onChanged: () => void;
  /** Delete an upstream; resolves the failure message, or `null` when it went through. */
  onDeleteProvider: (provider: ProviderDto) => Promise<string | null>;
}

/** The drawer a dialog returns to when it was opened from inside one. */
function backToDrawer(providerId: string, section: DrawerSection | null): Overlay | null {
  if (section === null) return null;
  return { kind: 'drawer', providerId, section, autoAddCredential: false };
}

/** The name of a capability in the viewer's language, falling back to its id. */
function useCapabilityName(capabilities: readonly CapabilityAdminDto[]) {
  const { locale } = useI18n();
  return (id: string): string => {
    const found = capabilities.find((capability) => capability.id === id);
    return found ? pickLabel(found.label, locale) : id;
  };
}

/**
 * The upstream an overlay is about. It comes from the list the page already holds; right after
 * "create" the list has not caught up yet, so a missing one is read on its own instead of
 * leaving the new drawer blank until the list refetch lands.
 */
function useOverlayProvider(
  providerId: string | null,
  providers: readonly ProviderDto[],
): ProviderDto | null {
  const listed = providerId === null ? null : (providers.find((p) => p.id === providerId) ?? null);
  const needsRead = providerId !== null && listed === null;
  const loader = useCallback(
    (signal: AbortSignal): Promise<ProviderDto | null> =>
      needsRead ? getCapabilityProvider(providerId, signal) : Promise.resolve(null),
    [needsRead, providerId],
  );
  const read = useAdminQuery(loader, [needsRead, providerId]);
  // A query keeps its previous answer while the next one loads: never show another upstream.
  return listed ?? (needsRead && read.data?.id === providerId ? read.data : null);
}

interface DrawerOverlayProps extends CapabilityOverlaysProps {
  overlay: Extract<Overlay, { kind: 'drawer' }>;
  provider: ProviderDto;
}

function DrawerOverlay(props: DrawerOverlayProps): ReactNode {
  const { overlay, provider, presets, onOverlayChange } = props;
  const { locale } = useI18n();
  const capabilityName = useCapabilityName(props.capabilities);
  const preset = presets.find((candidate) => candidate.id === provider.preset);
  return (
    <ProviderDrawer
      provider={provider}
      preset={preset}
      presetLabel={preset ? pickLabel(preset.label, locale) : provider.preset}
      capabilityName={capabilityName(provider.capabilityId)}
      section={overlay.section}
      autoAddCredential={overlay.autoAddCredential}
      onSectionChange={(section) => {
        onOverlayChange({ ...overlay, section, autoAddCredential: false });
      }}
      onClose={() => {
        onOverlayChange(null);
      }}
      onChanged={props.onChanged}
      onLiveTest={() => {
        onOverlayChange({ kind: 'live', providerId: provider.id, returnTo: 'credentials' });
      }}
      onEditEgress={() => {
        onOverlayChange({ kind: 'egress', providerId: provider.id, returnTo: 'egress' });
      }}
    />
  );
}

interface EgressOverlayProps {
  overlay: Extract<Overlay, { kind: 'egress' }>;
  provider: ProviderDto;
  onOverlayChange: (overlay: Overlay | null) => void;
  onChanged: () => void;
}

/** The airport binding, on the capability plane's own reader and writer. */
function EgressOverlay({
  overlay,
  provider,
  onOverlayChange,
  onChanged,
}: EgressOverlayProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const leave = (): void => {
    onOverlayChange(backToDrawer(provider.id, overlay.returnTo));
  };
  return (
    <ProviderEgressDialog
      provider={{ id: provider.id, name: provider.name }}
      subjectName={provider.name}
      load={getCapabilityProviderEgress}
      save={putCapabilityProviderEgress}
      onClose={leave}
      onSaved={() => {
        onChanged();
        toast.push({ title: t('capability.egress.saved'), tone: 'success' });
        leave();
      }}
    />
  );
}

/** The "new upstream" form; a created upstream opens its drawer on "add credentials". */
function CreateOverlay(props: CapabilityOverlaysProps): ReactNode {
  const { overlay, capabilities, presets, onOverlayChange, onChanged } = props;
  const { t } = useI18n();
  const toast = useToast();
  return (
    <ProviderFormDialog
      open={overlay?.kind === 'createProvider'}
      capabilities={capabilities}
      presets={presets}
      initialCapabilityId={overlay?.kind === 'createProvider' ? overlay.capabilityId : null}
      onClose={() => {
        onOverlayChange(null);
      }}
      onCreated={(created) => {
        onChanged();
        const title = t('capability.form.created', { name: created.name });
        toast.push({ title, tone: 'success' });
        onOverlayChange({
          kind: 'drawer',
          providerId: created.id,
          section: 'credentials',
          autoAddCredential: true,
        });
      }}
    />
  );
}

interface DeleteOverlayProps {
  provider: ProviderDto | null;
  onClose: () => void;
  onDeleteProvider: (provider: ProviderDto) => Promise<string | null>;
}

/** The delete confirmation with its own busy and failure state. */
function DeleteOverlay({ provider, onClose, onDeleteProvider }: DeleteOverlayProps): ReactNode {
  const [failure, setFailure] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  async function confirm(): Promise<void> {
    if (provider === null) return;
    setIsDeleting(true);
    setFailure(null);
    const message = await onDeleteProvider(provider);
    setIsDeleting(false);
    setFailure(message);
    if (message === null) onClose();
  }

  return (
    <DeleteProviderDialog
      provider={provider}
      isBusy={isDeleting}
      error={failure}
      onConfirm={() => {
        void confirm();
      }}
      onCancel={() => {
        setFailure(null);
        onClose();
      }}
    />
  );
}

/**
 * Renders the one overlay of the page. Only one is ever open: a dialog opened from inside the
 * upstream drawer (live test, egress) replaces it and brings it back on close, so two focus
 * traps never compete and Escape closes exactly what is on top.
 */
export function CapabilityOverlays(props: CapabilityOverlaysProps): ReactNode {
  const { overlay, providers, capabilities, onOverlayChange, onChanged } = props;
  const capabilityName = useCapabilityName(capabilities);
  const close = (): void => {
    onOverlayChange(null);
  };
  const target = useOverlayProvider(
    overlay !== null && 'providerId' in overlay ? overlay.providerId : null,
    providers,
  );

  return (
    <>
      {overlay?.kind === 'grants' ? (
        <GrantsDialog
          capabilityId={overlay.capabilityId}
          capabilityName={capabilityName(overlay.capabilityId)}
          onClose={close}
          onSaved={onChanged}
        />
      ) : null}
      <CreateOverlay {...props} />
      {overlay?.kind === 'drawer' && target !== null ? (
        <DrawerOverlay {...props} overlay={overlay} provider={target} />
      ) : null}
      {overlay?.kind === 'egress' && target !== null ? (
        <EgressOverlay
          overlay={overlay}
          provider={target}
          onOverlayChange={onOverlayChange}
          onChanged={onChanged}
        />
      ) : null}
      <ProbeDialog
        provider={overlay?.kind === 'probe' ? target : null}
        onClose={close}
        onProbed={onChanged}
      />
      <LiveTestDialog
        provider={overlay?.kind === 'live' ? target : null}
        onClose={() => {
          if (overlay?.kind === 'live') {
            onOverlayChange(backToDrawer(overlay.providerId, overlay.returnTo));
          }
        }}
        onTested={onChanged}
      />
      <DeleteOverlay
        provider={overlay?.kind === 'deleteProvider' ? target : null}
        onClose={close}
        onDeleteProvider={props.onDeleteProvider}
      />
    </>
  );
}
