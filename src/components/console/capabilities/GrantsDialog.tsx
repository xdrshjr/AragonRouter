'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import { getCapabilityGrants, putCapabilityGrants } from '@/components/console/api';
import type { CapabilityId, TierGrants } from '@/components/console/capability-types';
import { USER_TIERS } from '@/components/console/capability-types';
import { TIER_KEYS, describeFailure } from '@/components/console/capabilities/capability-copy';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GrantsFormProps {
  grants: TierGrants;
  disabled: boolean;
  onChange: (tier: keyof TierGrants, isAllowed: boolean) => void;
}

/**
 * The three tier switches and the consequence of leaving one off. The consequence is written
 * out because it is a hard `403 tier_denied` for every account on that tier, not a hint.
 */
export function GrantsForm({ grants, disabled, onChange }: GrantsFormProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <ul className="space-y-2">
        {USER_TIERS.map((tier) => (
          <li key={tier}>
            <Switch
              checked={grants[tier]}
              disabled={disabled}
              label={t(TIER_KEYS[tier])}
              description={t(TIER_KEYS[tier])}
              onCheckedChange={(isAllowed) => {
                onChange(tier, isAllowed);
              }}
            />
          </li>
        ))}
      </ul>
      <p className="text-xs leading-5 text-muted">{t('capability.grants.denyNote')}</p>
    </div>
  );
}

export interface GrantsDialogProps {
  capabilityId: CapabilityId;
  capabilityName: string;
  onClose: () => void;
  /** Called after a successful save so the matrix refetches its row. */
  onSaved: () => void;
}

/** The grants read fresh from the server, an editable copy, and the save that writes all three. */
function useGrantsDraft(capabilityId: CapabilityId, onSaved: () => void, onClose: () => void) {
  const { t } = useI18n();
  const toast = useToast();
  const loader = useCallback(
    (signal: AbortSignal) => getCapabilityGrants(capabilityId, signal),
    [capabilityId],
  );
  const stored = useAdminQuery(loader, [capabilityId]);
  const [draft, setDraft] = useState<TierGrants | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (stored.data !== null) setDraft(stored.data);
  }, [stored.data]);

  async function save(): Promise<void> {
    if (draft === null) return;
    setIsSaving(true);
    setFailure(null);
    try {
      await putCapabilityGrants(capabilityId, draft);
      toast.push({ title: t('capability.grants.saved'), tone: 'success' });
      onSaved();
      onClose();
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.grants.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  }

  const loadFailure = stored.error
    ? describeFailure(t, stored.error, 'capability.error.load')
    : null;
  return { draft, setDraft, isSaving, save, error: failure ?? loadFailure };
}

/**
 * Tier matrix of one capability. The grants are read fresh when the dialog opens (the matrix
 * row may be a minute old) and written with one `PUT` that names all three tiers.
 */
export function GrantsDialog({
  capabilityId,
  capabilityName,
  onClose,
  onSaved,
}: GrantsDialogProps): ReactNode {
  const { t } = useI18n();
  const grants = useGrantsDraft(capabilityId, onSaved, onClose);
  const { draft } = grants;
  return (
    <Modal
      open
      onClose={onClose}
      title={t('capability.grants.title', { name: capabilityName })}
      description={t('capability.grants.description')}
      size="sm"
      busy={grants.isSaving}
      error={grants.error}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={grants.isSaving}>
            {t('common.actions.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={grants.isSaving}
            loadingLabel={t('common.state.working')}
            disabled={draft === null}
            onClick={() => {
              void grants.save();
            }}
          >
            {t('capability.grants.save')}
          </Button>
        </>
      }
    >
      {draft === null ? (
        <LoadingBlock label={t('common.state.loading')} />
      ) : (
        <GrantsForm
          grants={draft}
          disabled={grants.isSaving}
          onChange={(tier, isAllowed) => {
            grants.setDraft({ ...draft, [tier]: isAllowed });
          }}
        />
      )}
    </Modal>
  );
}
