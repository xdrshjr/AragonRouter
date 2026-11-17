'use client';

import type { ReactNode } from 'react';
import { ConfirmDialog } from '@/components/ui/Modal';
import type { ProviderDto } from '@/components/console/capability-types';
import { useI18n } from '@/i18n/LocaleProvider';

/**
 * What deleting an upstream takes with it, as numbers: every credential of its pool
 * (`pool.total`) and its jobs that are still queued or running (`liveJobs`), which are marked
 * cancelled here while the upstream goes on running and billing them.
 */
export function DeleteProviderNotice({ provider }: { provider: ProviderDto }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <p>
        {t('capability.provider.deleteBody', {
          name: provider.name,
          credentials: provider.pool.total,
          jobs: provider.liveJobs,
        })}
      </p>
      {provider.liveJobs > 0 ? (
        <p className="font-medium text-text">{t('capability.provider.deleteJobsNote')}</p>
      ) : null}
      <p className="font-medium text-text">{t('capability.credential.deleteIrreversible')}</p>
    </div>
  );
}

export interface DeleteProviderDialogProps {
  provider: ProviderDto | null;
  isBusy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** The confirmation before an upstream is deleted. */
export function DeleteProviderDialog({
  provider,
  isBusy,
  error,
  onConfirm,
  onCancel,
}: DeleteProviderDialogProps): ReactNode {
  const { t } = useI18n();
  return (
    <ConfirmDialog
      open={provider !== null}
      title={t('capability.provider.deleteTitle', { name: provider?.name ?? '' })}
      description={provider === null ? '' : <DeleteProviderNotice provider={provider} />}
      confirmLabel={t('capability.provider.deleteConfirm')}
      destructive
      busy={isBusy}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
