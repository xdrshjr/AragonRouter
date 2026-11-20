'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Checkbox } from '@/components/ui/Checkbox';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useI18n } from '@/i18n/LocaleProvider';

export interface RevealDialogProps {
  open: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The gate before an administrator reads a user's saved content. The request is only sent
 * after the acknowledgement box is ticked, and the box starts cleared every time the dialog
 * opens, so a previous consent never carries over to the next view.
 */
export function RevealDialog({ open, busy, error, onConfirm, onCancel }: RevealDialogProps): ReactNode {
  const { t } = useI18n();
  const [understood, setUnderstood] = useState(false);
  useEffect(() => {
    if (!open) setUnderstood(false);
  }, [open]);
  return (
    <ConfirmDialog
      open={open}
      title={t('intelligence.user.revealTitle')}
      description={
        <div className="space-y-3">
          <p>{t('intelligence.user.revealDescription')}</p>
          <Checkbox
            label={t('intelligence.user.revealCheckbox')}
            checked={understood}
            onCheckedChange={setUnderstood}
          />
        </div>
      }
      confirmLabel={t('intelligence.user.revealConfirm')}
      busy={busy}
      error={error}
      isConfirmDisabled={!understood}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
