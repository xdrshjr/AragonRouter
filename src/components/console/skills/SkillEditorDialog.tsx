'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import {
  SkillEditor,
  type SkillFormValue,
} from '@/components/console/skills/SkillEditor';
import { isValidSlug, splitTagInput } from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SkillEditorDialogProps {
  open: boolean;
  mode: 'create' | 'edit';
  /** The starting form: an empty draft, a stored skill, or an imported draft. */
  initial: SkillFormValue;
  /** Frontmatter of an uploaded or imported draft, shown as a summary. */
  frontmatter?: Readonly<Record<string, unknown>> | null;
  /** The server's `details.field`, when a previous attempt named one. */
  invalidField?: string | null;
  /** Why the last save failed. Rendered inside the dialog: the page behind it is covered. */
  error?: string | null;
  onClose: () => void;
  /** Resolves `true` when the write landed (the dialog then closes itself). */
  onSubmit: (value: SkillFormValue, tags: string[]) => Promise<boolean>;
}

/**
 * The create/edit dialog: the editor plus the one footer that saves.
 *
 * It exists so the member workbench and the platform library share the same last-editor
 * behaviour (spec SK 9.3-4: nothing is stored before the owner has seen it here), including
 * `Cmd/Ctrl+Enter` - which the editor itself forwards to this save.
 */
export function SkillEditorDialog({
  open,
  mode,
  initial,
  frontmatter = null,
  invalidField = null,
  error = null,
  onClose,
  onSubmit,
}: SkillEditorDialogProps): ReactNode {
  const { t } = useI18n();
  const [value, setValue] = useState<SkillFormValue>(initial);
  const [busy, setBusy] = useState(false);

  // A new target must not inherit the previous draft.
  useEffect(() => {
    if (open) setValue(initial);
    // The initial object is rebuilt by the caller; its content is the cache key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial.slug, initial.name, mode]);

  async function submit(): Promise<void> {
    // The keyboard path and the button share one gate: the server owns the rules, this only
    // keeps an obviously unusable draft (a bad slug, an empty name) from being sent at all.
    if (busy || !canSave(value)) return;
    setBusy(true);
    try {
      const ok = await onSubmit(value, splitTagInput(value.tags));
      if (ok) onClose();
    } finally {
      setBusy(false);
    }
  }

  // The server owns the rule; this only keeps an obviously unusable draft from being sent.
  // The body check is here because `validate.ts` refuses an empty one: without it the button
  // was enabled and the save came back as `body is required` (R2-09).
  const canSave = (form: SkillFormValue): boolean =>
    isValidSlug(form.slug) && form.name.trim().length > 0 && form.body.trim().length > 0;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      busy={busy}
      error={error}
      title={mode === 'create' ? t('skill.editor.createTitle') : t('skill.editor.editTitle')}
      description={t('skill.editor.descriptionLine')}
      footer={
        <>
          <Button variant="secondary" size="sm" disabled={busy} onClick={onClose}>
            {t('skill.action.cancel')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={busy}
            disabled={!canSave(value)}
            onClick={() => {
              void submit();
            }}
          >
            {t('skill.action.save')}
          </Button>
        </>
      }
    >
      <SkillEditor
        value={value}
        onChange={setValue}
        onSubmit={() => {
          void submit();
        }}
        mode={mode}
        busy={busy}
        frontmatter={frontmatter}
        invalidField={invalidField}
      />
    </Modal>
  );
}
