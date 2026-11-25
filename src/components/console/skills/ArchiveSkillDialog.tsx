'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { isAbortError } from '@/components/console/api';
import { Field, Textarea } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { describeSkillFailure } from '@/components/console/skills/skills-copy';
import { useI18n } from '@/i18n/LocaleProvider';

export interface ArchiveSkillDialogProps {
  /** The skill being retired; `null` keeps the dialog closed. */
  target: { id: string; name: string; slug: string } | null;
  /**
   * The efficacy sentence the operator starts from ("delivered 128 / fetched 12 / helped 4").
   * The platform supplies the material; the human writes the reason (spec E §8.3).
   */
  summary: string;
  onCancel: () => void;
  /** Retires the skill with the note; a rejected promise keeps the dialog open with the reason. */
  onConfirm: (id: string, note: string) => Promise<void>;
}

/**
 * Archiving is reversible, so it does not ask for the slug - but it does ask *why*.
 *
 * The note is prefilled with the efficacy numbers, because that is what makes "this card was not
 * working" auditable later: the operator edits prose, the platform does not write the sentence.
 */
export function ArchiveSkillDialog({
  target,
  summary,
  onCancel,
  onConfirm,
}: ArchiveSkillDialogProps): ReactNode {
  const { t } = useI18n();
  const [note, setNote] = useState(summary);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // A new target starts from its own numbers, never from the previous skill's note.
  useEffect(() => {
    setNote(summary);
    setProblem(null);
  }, [target?.id, summary]);

  async function confirm(): Promise<void> {
    if (target === null) return;
    setBusy(true);
    setProblem(null);
    try {
      await onConfirm(target.id, note);
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={target !== null}
      onClose={onCancel}
      title={t('skill.archive.title', { name: target?.name ?? '' })}
      description={t('skill.archive.body')}
      busy={busy}
      error={problem}
      size="md"
      footer={
        <>
          <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>
            {t('skill.action.cancel')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            loading={busy}
            onClick={() => {
              void confirm();
            }}
          >
            {t('skill.action.archive')}
          </Button>
        </>
      }
    >
      <Field label={t('skill.archive.noteLabel')} hint={t('skill.archive.noteHint')} caps>
        {(ids) => (
          <Textarea
            {...ids}
            rows={3}
            value={note}
            maxLength={200}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        )}
      </Field>
    </Modal>
  );
}
