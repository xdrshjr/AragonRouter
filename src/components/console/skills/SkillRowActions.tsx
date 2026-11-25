'use client';

import type { ReactNode } from 'react';
import {
  Archive,
  CheckCircle2,
  FileText,
  Link2,
  Pencil,
  Trash2,
  Undo2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { SkillRow, SkillStatusValue } from '@/components/console/api';
import { useI18n } from '@/i18n/LocaleProvider';

/** What a row can ask of the page. The handlers live in the panel, not in the table. */
export interface SkillRowActions {
  onOpen: (skill: SkillRow) => void;
  onEdit: (skill: SkillRow) => void;
  onState: (skill: SkillRow, state: SkillStatusValue) => void;
  onShare: (skill: SkillRow) => void;
  onDelete: (skill: SkillRow) => void;
}

export interface SkillRowActionsProps extends SkillRowActions {
  skill: SkillRow;
  /** True while any write on this row is in flight: every button stays disabled. */
  busy: boolean;
}

/**
 * The row's inline actions: open, edit, publish, archive/restore, share, delete.
 *
 * Icon buttons rather than a menu: six targets fit in one 44 px row, and each one keeps its
 * own accessible name (which includes the skill's name, so a screen reader hears *which*
 * skill a "Delete" belongs to).
 */
export function SkillRowActionButtons({
  skill,
  busy,
  onOpen,
  onEdit,
  onState,
  onShare,
  onDelete,
}: SkillRowActionsProps): ReactNode {
  const { t } = useI18n();
  const name = skill.name.length > 0 ? skill.name : skill.slug;
  return (
    <div className="flex items-center justify-end gap-0.5">
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        disabled={busy}
        aria-label={t('skill.action.openAria', { name })}
        title={t('skill.action.open')}
        onClick={() => {
          onOpen(skill);
        }}
      >
        <FileText size={14} aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        disabled={busy}
        aria-label={t('skill.action.editAria', { name })}
        title={t('skill.action.edit')}
        onClick={() => {
          onEdit(skill);
        }}
      >
        <Pencil size={14} aria-hidden="true" />
      </Button>
      {skill.status === 'archived' ? (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          disabled={busy}
          aria-label={t('skill.action.restoreAria', { name })}
          title={t('skill.action.restore')}
          onClick={() => {
            onState(skill, 'draft');
          }}
        >
          <Undo2 size={14} aria-hidden="true" />
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          disabled={busy}
          aria-label={t('skill.action.archiveAria', { name })}
          title={t('skill.action.archive')}
          onClick={() => {
            onState(skill, 'archived');
          }}
        >
          <Archive size={14} aria-hidden="true" />
        </Button>
      )}
      {skill.status === 'published' ? null : (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          disabled={busy}
          aria-label={t('skill.action.publishAria', { name })}
          title={t('skill.action.publish')}
          onClick={() => {
            onState(skill, 'published');
          }}
        >
          <CheckCircle2 size={14} aria-hidden="true" />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        disabled={busy || skill.status !== 'published'}
        aria-label={t('skill.action.shareAria', { name })}
        title={t('skill.action.share')}
        onClick={() => {
          onShare(skill);
        }}
      >
        <Link2 size={14} aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7"
        disabled={busy}
        aria-label={t('skill.action.deleteAria', { name })}
        title={t('skill.action.delete')}
        onClick={() => {
          onDelete(skill);
        }}
      >
        <Trash2 size={14} aria-hidden="true" className="text-[color:var(--danger-text)]" />
      </Button>
    </div>
  );
}
