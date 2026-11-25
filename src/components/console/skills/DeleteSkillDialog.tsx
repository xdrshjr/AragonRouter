'use client';

import { useState, type ReactNode } from 'react';
import { isAbortError } from '@/components/console/api';
import { ConfirmDialog } from '@/components/ui/Modal';
import { describeSkillFailure } from '@/components/console/skills/skills-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface DeleteSkillDialogProps {
  /** The row to delete; `null` keeps the dialog closed. */
  target: { id: string; name: string; slug: string } | null;
  onCancel: () => void;
  /** Performs the delete; a rejected promise keeps the dialog open with the reason. */
  onConfirm: (id: string) => Promise<void>;
}

/**
 * Deleting a skill cannot be undone (its revisions, files and links go with it), so the
 * dialog asks for the slug - the same threshold the console uses for "erase everything".
 */
export function DeleteSkillDialog({
  target,
  onCancel,
  onConfirm,
}: DeleteSkillDialogProps): ReactNode {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function confirm(): Promise<void> {
    if (target === null) return;
    setBusy(true);
    setProblem(null);
    try {
      await onConfirm(target.id);
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={target !== null}
      title={t('skill.delete.title', { name: target?.name ?? '' })}
      description={t('skill.delete.body')}
      confirmLabel={t('skill.delete.confirm')}
      destructive
      busy={busy}
      error={problem}
      requireText={target?.slug ?? ''}
      onConfirm={() => {
        void confirm();
      }}
      onCancel={() => {
        setProblem(null);
        onCancel();
      }}
    />
  );
}
