'use client';

import { useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { ConfirmDialog } from '@/components/ui/Modal';
import type { SkillFileView } from '@/components/console/api';
import { formatUnits, isValidSkillFilePath } from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SkillFilesPanelProps {
  files: readonly SkillFileView[];
  /** Write one file (upsert); resolves `false` when the server refused it. */
  onWrite: (path: string, content: string) => Promise<boolean>;
  onDelete: (path: string) => Promise<boolean>;
  busy?: boolean;
}

/** Attachments: readable material a client fetches, never something the gateway executes. */
export function SkillFilesPanel({
  files,
  onWrite,
  onDelete,
  busy = false,
}: SkillFilesPanelProps): ReactNode {
  const { t } = useI18n();
  const [path, setPath] = useState('references/');
  const [content, setContent] = useState('');
  // Deleting an attachment is destructive and one click away from a list row, so it asks first.
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const pathValid = isValidSkillFilePath(path);

  async function submit(): Promise<void> {
    if (!pathValid || content.trim().length === 0) return;
    const ok = await onWrite(path.trim(), content);
    if (ok) {
      setContent('');
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-xs leading-5 text-muted">{t('skill.files.hint')}</p>
      {files.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted">
          {t('skill.files.empty')}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {files.map((file) => (
            <li key={file.path} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="mono truncate text-xs text-text">{file.path}</p>
                <p className="text-[11px] leading-4 text-muted">
                  {t('skill.files.size', { units: formatUnits(file.bytes) })}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <CopyButton
                  value={file.path}
                  label={t('skill.files.copy')}
                  ariaLabel={t('skill.files.copyAria', { path: file.path })}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  disabled={busy}
                  aria-label={t('skill.files.deleteAria', { path: file.path })}
                  onClick={() => {
                    setPendingDelete(file.path);
                  }}
                >
                  <Trash2 size={13} aria-hidden="true" className="text-[color:var(--danger-text)]" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="space-y-2 rounded-md border border-border bg-surface-2 p-3">
        <Field
          label={t('skill.files.path')}
          hint={t('skill.files.pathHint')}
          error={pathValid ? null : t('skill.files.pathError')}
        >
          <Input
            value={path}
            mono
            disabled={busy}
            invalid={!pathValid}
            onChange={(event) => {
              setPath(event.target.value);
            }}
          />
        </Field>
        <Field label={t('skill.files.content')}>
          <Textarea
            rows={4}
            className="mono text-xs leading-5"
            value={content}
            disabled={busy}
            aria-label={t('skill.files.contentAria')}
            onChange={(event) => {
              setContent(event.target.value);
            }}
          />
        </Field>
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            disabled={!pathValid || content.trim().length === 0}
            onClick={() => {
              void submit();
            }}
          >
            {t('skill.files.add')}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        destructive
        busy={busy}
        title={t('skill.files.deleteTitle')}
        description={t('skill.files.deleteBody', { path: pendingDelete ?? '' })}
        confirmLabel={t('skill.action.delete')}
        cancelLabel={t('skill.action.cancel')}
        onCancel={() => {
          setPendingDelete(null);
        }}
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target !== null) void onDelete(target);
        }}
      />
    </div>
  );
}
