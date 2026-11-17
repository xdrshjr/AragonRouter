'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { getProviderEgress, listAirports, putProviderEgress } from '@/components/console/api';
import { localizeApiError } from '@/components/console/api-error-copy';
import type {
  ProviderEgressInput, ProviderEgressPublic, ProviderPublic,
} from '@/components/console/types';
import { EgressFields } from '@/components/console/airports/EgressFields';
import { describeAirportFailure } from '@/components/console/airports/airport-copy';
import { useEgressDraft, type EgressDraft } from '@/components/console/airports/egress-draft';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey, Translate } from '@/i18n/types';

export interface ProviderEgressDialogProps {
  provider: Pick<ProviderPublic, 'id' | 'name'>;
  onClose: () => void;
  onSaved: (binding: ProviderEgressPublic) => void;
  /** Reader, writer and title name; each defaults to the text provider's (spec 5.12). */
  load?: (providerId: string, signal: AbortSignal) => Promise<ProviderEgressPublic>;
  save?: (providerId: string, input: ProviderEgressInput) => Promise<ProviderEgressPublic>;
  subjectName?: string;
}

/**
 * Operator text for a failed request. A server message stays as the server wrote it (the
 * API does not negotiate a language); the two transport notices are ours, and so is the
 * sentence for a failure that carries no message at all (the transport would say it in
 * English there).
 */
export function describeEgressFailure(
  t: Translate,
  cause: unknown,
  fallbackKey: MessageKey,
): string {
  const hasMessage = cause instanceof Error && cause.message.trim().length > 0;
  if (!hasMessage) return t(fallbackKey);
  return localizeApiError(t, describeAirportFailure(cause));
}

interface SaveControls {
  isSaving: boolean;
  error: string | null;
  save: () => void;
}

/** Writes the draft as one whole-binding PUT; a failure stays inside the dialog. */
function useEgressSave(
  providerId: string,
  persist: NonNullable<ProviderEgressDialogProps['save']>,
  draft: EgressDraft,
  onSaved: (binding: ProviderEgressPublic) => void,
): SaveControls {
  const { t } = useI18n();
  const [isSaving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const saved = await persist(providerId, {
        mode: draft.mode,
        strategy: draft.strategy,
        ...(draft.mode === 'airport' ? { airportIds: draft.selected } : {}),
        pinnedNodeId: draft.pinnedNodeId,
        allowDirectFallback: draft.isDirectFallbackAllowed,
      });
      onSaved(saved);
    } catch (cause) {
      setError(describeEgressFailure(t, cause, 'egress.error.save'));
    } finally {
      setSaving(false);
    }
  }

  return {
    isSaving,
    error,
    save: () => {
      void submit();
    },
  };
}

interface FooterProps {
  isSaving: boolean;
  isSaveDisabled: boolean;
  onClose: () => void;
  onSave: () => void;
}

function EgressFooter({ isSaving, isSaveDisabled, onClose, onSave }: FooterProps): ReactNode {
  const { t } = useI18n();
  return (
    <>
      <Button variant="secondary" size="sm" onClick={onClose} disabled={isSaving}>
        {t('common.actions.cancel')}
      </Button>
      <Button
        variant="primary"
        size="sm"
        loading={isSaving}
        loadingLabel={t('egress.saving')}
        disabled={isSaveDisabled}
        onClick={onSave}
      >
        {t('egress.save')}
      </Button>
    </>
  );
}

/**
 * How one provider leaves the building.
 *
 * The dialog is mounted only while it is open (the panel decides), so both queries run
 * exactly once per opening and a cancel can never leave a request behind. `Allow direct
 * fallback` defaults to off and carries its warning inline: turning it on is the difference
 * between "requests fail with 503" and "requests quietly use the server IP".
 */
export function ProviderEgressDialog({
  provider,
  onClose,
  onSaved,
  load = getProviderEgress,
  save: persist = putProviderEgress,
  subjectName,
}: ProviderEgressDialogProps): ReactNode {
  const { t } = useI18n();
  const binding = useAdminQuery(
    useCallback((signal: AbortSignal) => load(provider.id, signal), [load, provider.id]),
    [provider.id],
  );
  const loadAirports = useCallback((signal: AbortSignal) => listAirports({}, signal), []);
  const airports = useAdminQuery(loadAirports, []);
  const draft = useEgressDraft(binding.data);
  const saver = useEgressSave(provider.id, persist, draft, onSaved);

  const pinnedName =
    draft.pinnedNodeId === null
      ? null
      : (binding.data?.pinnedNodeName ?? t('egress.pinnedMissing'));
  // A binding or airport list that failed to load leaves the draft at its defaults, and the
  // save is a whole-binding PUT: letting it through would overwrite the stored binding.
  const loadFailure = binding.error ?? airports.error;
  const loadError = loadFailure === null ? null : describeEgressFailure(t, loadFailure, 'egress.error.load');
  const isLoading = binding.loading || airports.loading;
  const hasEmptyPool = draft.mode === 'airport' && draft.selected.length === 0;

  return (
    <Modal
      open
      onClose={onClose}
      title={t('egress.title', { name: subjectName ?? provider.name })}
      description={t('egress.description')}
      size="lg"
      busy={saver.isSaving}
      error={saver.error ?? loadError}
      footer={
        <EgressFooter
          isSaving={saver.isSaving}
          isSaveDisabled={isLoading || loadFailure !== null || hasEmptyPool}
          onClose={onClose}
          onSave={saver.save}
        />
      }
    >
      {isLoading ? (
        <LoadingBlock label={t('egress.loading')} />
      ) : (
        <EgressFields
          draft={draft}
          airports={airports.data ?? []}
          pinnedName={pinnedName}
          disabled={saver.isSaving}
        />
      )}
    </Modal>
  );
}
