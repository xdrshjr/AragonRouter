'use client';

import { useState, type ReactNode } from 'react';
import { Undo2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import type { SkillRevisionView } from '@/components/console/api';
import { formatDateTimeShort } from '@/components/console/format';
import { SKILL_ACTOR_KEYS } from '@/components/console/skills/skills-copy';
import { formatUnits } from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SkillRevisionsPanelProps {
  revisions: readonly SkillRevisionView[];
  /** The stored revision number, so the newest row is marked instead of guessed. */
  current: number;
  onRestore: (revision: number) => Promise<boolean>;
  busy?: boolean;
}

/**
 * The last ten revisions: when, who, what it weighed and the note the writer left.
 *
 * A restore copies the old text back as a *new* revision, so the list never loses a step;
 * that is stated in the confirm dialog rather than left to be discovered.
 */
export function SkillRevisionsPanel({
  revisions,
  current,
  onRestore,
  busy = false,
}: SkillRevisionsPanelProps): ReactNode {
  const { t } = useI18n();
  const [pending, setPending] = useState<SkillRevisionView | null>(null);

  if (revisions.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted">
        {t('skill.versions.empty')}
      </p>
    );
  }

  async function confirm(): Promise<void> {
    if (pending === null) return;
    const ok = await onRestore(pending.revision);
    if (ok) setPending(null);
  }

  return (
    <div className="space-y-2">
      <p className="text-xs leading-5 text-muted">{t('skill.versions.hint')}</p>
      <ul className="divide-y divide-border rounded-md border border-border">
        {revisions.map((revision) => (
          <li key={revision.revision} className="flex items-start justify-between gap-2 px-3 py-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge mono>v{revision.revision}</Badge>
                {revision.revision === current ? <Badge tone="brand">{t('skill.versions.current')}</Badge> : null}
                <Badge>{t(SKILL_ACTOR_KEYS[revision.actor])}</Badge>
                <span className="text-[11px] text-muted">
                  {formatDateTimeShort(new Date(revision.createdAt).toISOString())}
                </span>
                <span className="text-[11px] text-muted">{formatUnits(revision.bytes)}</span>
              </div>
              <p className="mt-0.5 truncate text-xs text-text">
                {revision.name.length > 0 ? revision.name : t('skill.versions.untitled')}
              </p>
              {revision.note.length > 0 ? (
                <p className="truncate text-[11px] leading-4 text-muted">{revision.note}</p>
              ) : null}
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 shrink-0"
              disabled={busy || revision.revision === current}
              aria-label={t('skill.versions.restoreAria', { revision: revision.revision })}
              onClick={() => {
                setPending(revision);
              }}
            >
              <Undo2 size={13} aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={pending !== null}
        title={t('skill.versions.confirmTitle', { revision: pending?.revision ?? 0 })}
        description={t('skill.versions.confirmBody')}
        confirmLabel={t('skill.versions.restore')}
        busy={busy}
        onConfirm={() => {
          void confirm();
        }}
        onCancel={() => {
          setPending(null);
        }}
      />
    </div>
  );
}
