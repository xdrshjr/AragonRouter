'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { useToast } from '@/components/ui/Toast';
import { putCapabilityQuota } from '@/components/console/api';
import type { CapabilityAdminDto, CapabilityId } from '@/components/console/capability-types';
import { parseDailyLimit } from '@/components/console/capabilities/capability-state';
import {
  UNIT_KEYS,
  describeFailure,
  pickLabel,
} from '@/components/console/capabilities/capability-copy';
import {
  ScopePicker,
  type ScopeOption,
  type ScopeType,
} from '@/components/console/capabilities/ScopePicker';
import { useI18n } from '@/i18n/LocaleProvider';

export interface QuotaOverrideDialogProps {
  open: boolean;
  scopeType: ScopeType;
  capabilities: readonly CapabilityAdminDto[];
  onClose: () => void;
  /** Called after the override was stored so the list refetches. */
  onSaved: () => void;
}

/** The chosen target, capability and limit, and the `PUT` that stores them. */
function useOverrideForm(props: QuotaOverrideDialogProps) {
  const { open, scopeType, onClose, onSaved } = props;
  const { t } = useI18n();
  const toast = useToast();
  const [target, setTarget] = useState<ScopeOption | null>(null);
  const [capabilityId, setCapabilityId] = useState<CapabilityId | ''>('');
  const [limit, setLimit] = useState('');
  const [failure, setFailure] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTarget(null);
    setCapabilityId('');
    setLimit('');
    setFailure(null);
  }, [open, scopeType]);

  const parsedLimit = parseDailyLimit(limit);
  const canSave = target !== null && capabilityId !== '' && parsedLimit !== null;

  async function save(): Promise<void> {
    if (target === null || capabilityId === '' || parsedLimit === null) return;
    setIsSaving(true);
    setFailure(null);
    try {
      await putCapabilityQuota({
        scopeType,
        scopeId: target.id,
        capabilityId,
        dailyLimit: parsedLimit,
      });
      toast.push({ title: t('capability.quotas.saved'), tone: 'success' });
      onSaved();
      onClose();
    } catch (cause) {
      setFailure(describeFailure(t, cause, 'capability.quotas.saveFailed'));
    } finally {
      setIsSaving(false);
    }
  }

  return {
    target,
    setTarget,
    capabilityId,
    setCapabilityId,
    limit,
    setLimit,
    parsedLimit,
    canSave,
    failure,
    isSaving,
    save,
  };
}

type OverrideForm = ReturnType<typeof useOverrideForm>;

function OverrideFields({
  form,
  props,
}: {
  form: OverrideForm;
  props: QuotaOverrideDialogProps;
}): ReactNode {
  const { t, locale } = useI18n();
  const chosen = props.capabilities.find((capability) => capability.id === form.capabilityId);
  const hasLimitProblem = form.limit !== '' && form.parsedLimit === null;
  return (
    <div className="space-y-4">
      <ScopePicker scopeType={props.scopeType} value={form.target} onChange={form.setTarget} />
      <Field label={t('capability.quotas.capability')}>
        {({ id }) => (
          <Select
            id={id}
            value={form.capabilityId}
            placeholder={t('capability.quotas.capabilityPlaceholder')}
            options={props.capabilities.map((capability) => ({
              value: capability.id,
              label: pickLabel(capability.label, locale),
            }))}
            onChange={(event) => {
              form.setCapabilityId(event.target.value as CapabilityId);
            }}
          />
        )}
      </Field>
      <Field
        label={t('capability.quotas.limit')}
        hint={t('capability.limit.hint')}
        error={hasLimitProblem ? t('capability.limit.invalid') : null}
      >
        <div className="flex items-center gap-2">
          <Input
            inputMode="numeric"
            mono
            block={false}
            className="w-28 text-right"
            value={form.limit}
            onChange={(event) => {
              form.setLimit(event.target.value);
            }}
          />
          {chosen ? (
            <span className="text-xs text-muted">{t(UNIT_KEYS[chosen.quotaUnit])}</span>
          ) : null}
        </div>
      </Field>
    </div>
  );
}

/**
 * Add a daily-limit override for one account or key: pick who (searchable), which capability
 * and the limit (`0` = unlimited). An override beats the capability's default for that scope
 * only; deleting it later restores inheritance.
 */
export function QuotaOverrideDialog(props: QuotaOverrideDialogProps): ReactNode {
  const { t } = useI18n();
  const form = useOverrideForm(props);
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t('capability.quotas.addTitle')}
      description={t('capability.quotas.addDescription')}
      busy={form.isSaving}
      error={form.failure}
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={props.onClose} disabled={form.isSaving}>
            {t('common.actions.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={form.isSaving}
            loadingLabel={t('common.state.working')}
            disabled={!form.canSave}
            onClick={() => {
              void form.save();
            }}
          >
            {t('capability.quotas.addSave')}
          </Button>
        </>
      }
    >
      <OverrideFields form={form} props={props} />
    </Modal>
  );
}
