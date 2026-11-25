'use client';

import type { ReactNode } from 'react';
import { CheckCircle2, Flag, Pin } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Checkbox } from '@/components/ui/Checkbox';
import { Switch } from '@/components/ui/Switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import type { SkillRow } from '@/components/console/api';
import { formatDateTimeShort } from '@/components/console/format';
import {
  READINESS_LEVEL_KEYS,
  SKILL_SCOPE_KEYS,
  SKILL_STATUS_KEYS,
} from '@/components/console/skills/skills-copy';
import {
  SkillRowActionButtons,
  type SkillRowActions,
} from '@/components/console/skills/SkillRowActions';
import {
  formatUnits,
  highlightSegments,
  type SkillView,
} from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';
import type { BadgeTone } from '@/components/ui/Badge';

/** Status tones: published is the brand green, draft neutral, archived muted. */
export const SKILL_STATUS_TONES: Readonly<Record<SkillRow['status'], BadgeTone>> = {
  published: 'success',
  draft: 'neutral',
  archived: 'neutral',
};

/** Mark the needle the search box holds, so a long list shows *why* a row matched. */
export function Highlighted({ text, query }: { text: string; query: string }): ReactNode {
  const segments = highlightSegments(text, query);
  return (
    <>
      {segments.map((segment, index) =>
        segment.match ? (
          <mark
            key={index}
            className="rounded-sm bg-[color:var(--warning-soft)] px-0.5 text-text"
          >
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  );
}

interface NameCellProps {
  skill: SkillRow;
  query: string;
}

function NameCell({ skill, query }: NameCellProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5">
        <span className="truncate text-sm font-medium text-text">
          <Highlighted text={skill.name.length > 0 ? skill.name : skill.slug} query={query} />
        </span>
        {skill.pinned ? (
          <Pin size={12} aria-label={t('skill.list.pinnedAria')} className="shrink-0 text-brand" />
        ) : null}
        {skill.shareState === 'offered' ? <Badge tone="warning">{t('skill.share.offered')}</Badge> : null}
        {skill.shareState === 'rejected' ? <Badge tone="danger">{t('skill.share.rejected')}</Badge> : null}
        {skill.shareState === 'adopted' ? (
          <Badge tone="brand">
            <CheckCircle2 size={10} aria-hidden="true" />
            {t('skill.share.adopted')}
          </Badge>
        ) : null}
        {/* Two list signals of the efficacy round: a card that is not worth delivering in its
            current shape, and one a human already flagged. `ready` stays quiet on purpose. */}
        {skill.readiness.level === 'ready' ? null : (
          <Badge tone={skill.readiness.level === 'weak' ? 'danger' : 'warning'}>
            {t(READINESS_LEVEL_KEYS[skill.readiness.level])}
          </Badge>
        )}
        {skill.flagged ? (
          <Badge tone="warning">
            <Flag size={10} aria-hidden="true" />
            {t('skill.efficacy.attentionChip')}
          </Badge>
        ) : null}
      </div>
      <p className="mono truncate text-[11px] leading-4 text-muted">
        <Highlighted text={skill.slug} query={query} />
      </p>
    </div>
  );
}

function Toggle({ skill, busy, onToggle }: { skill: SkillRow; busy: boolean; onToggle: (on: boolean) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <Switch
      size="sm"
      checked={skill.enabled}
      pending={busy}
      label={t('skill.list.toggleAria', { name: skill.name.length > 0 ? skill.name : skill.slug })}
      onCheckedChange={onToggle}
    />
  );
}

export interface SkillListProps extends SkillRowActions {
  rows: readonly SkillRow[];
  view: SkillView;
  /** The search needle, for the highlight. */
  query: string;
  /** Ids with a write in flight: their switch and buttons are disabled. */
  busyIds: ReadonlySet<string>;
  onToggleEnabled: (skill: SkillRow, enabled: boolean) => void;
  /** Rendered instead of the list when there is nothing to show. */
  empty: ReactNode;
  /** Administrator bulk actions: shows one checkbox per row and a select-all box. */
  selectable?: boolean;
  selected?: ReadonlySet<string>;
  onSelect?: (id: string, checked: boolean) => void;
  onSelectAll?: (checked: boolean) => void;
}

/** The library, as a dense table (44 px rows) or as cards on a narrow screen. */
export function SkillList({
  rows,
  view,
  query,
  busyIds,
  onToggleEnabled,
  empty,
  selectable = false,
  selected,
  onSelect,
  onSelectAll,
  ...actions
}: SkillListProps): ReactNode {
  const { t } = useI18n();
  if (rows.length === 0) return <>{empty}</>;
  const chosen = selected ?? new Set<string>();
  const allChosen = rows.length > 0 && rows.every((row) => chosen.has(row.id));

  if (view === 'cards') {
    return (
      <ul className="space-y-2">
        {rows.map((skill) => (
          <li key={skill.id}>
            <div className="rounded-card border border-border bg-surface p-3 shadow-card">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2">
                  {selectable ? (
                    <Checkbox
                      checked={chosen.has(skill.id)}
                      label={t('skill.list.selectAria', { name: skill.name.length > 0 ? skill.name : skill.slug })}
                      onCheckedChange={(checked) => {
                        onSelect?.(skill.id, checked);
                      }}
                    />
                  ) : null}
                  <NameCell skill={skill} query={query} />
                </div>
                <Toggle
                  skill={skill}
                  busy={busyIds.has(skill.id)}
                  onToggle={(on) => {
                    onToggleEnabled(skill, on);
                  }}
                />
              </div>
              {skill.description.length > 0 ? (
                <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-muted">{skill.description}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge tone={SKILL_STATUS_TONES[skill.status]} dot>
                  {t(SKILL_STATUS_KEYS[skill.status])}
                </Badge>
                <Badge>{t(SKILL_SCOPE_KEYS[skill.scope])}</Badge>
                <Badge mono>v{skill.version}</Badge>
                <span className="text-[11px] text-muted">
                  {t('skill.list.servedOnce', { count: skill.servedCount })}
                </span>
                <span className="text-[11px] text-muted">{formatUnits(skill.units.full)}</span>
                <span className="text-[11px] text-muted">{formatDateTimeShort(new Date(skill.updatedAt).toISOString())}</span>
              </div>
              <div className="mt-2 border-t border-border pt-2">
                <SkillRowActionButtons
                  skill={skill}
                  busy={busyIds.has(skill.id)}
                  onOpen={actions.onOpen}
                  onEdit={actions.onEdit}
                  onState={actions.onState}
                  onPin={actions.onPin}
                  onShare={actions.onShare}
                  onDelete={actions.onDelete}
                />
              </div>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Table minWidth={760} caption={t('skill.list.caption')}>
      <TableHeader>
        <TableRow>
          {selectable ? (
            <TableHead className="w-8">
              <Checkbox
                checked={allChosen}
                label={t('skill.list.selectAllAria')}
                onCheckedChange={(checked) => {
                  onSelectAll?.(checked);
                }}
              />
            </TableHead>
          ) : null}
          <TableHead>{t('skill.col.name')}</TableHead>
          <TableHead>{t('skill.col.status')}</TableHead>
          <TableHead>{t('skill.col.scope')}</TableHead>
          <TableHead align="right">{t('skill.col.version')}</TableHead>
          <TableHead align="right">{t('skill.col.served')}</TableHead>
          <TableHead>{t('skill.col.updated')}</TableHead>
          <TableHead align="center">{t('skill.col.enabled')}</TableHead>
          <TableHead align="right">{t('skill.col.actions')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((skill) => (
          <TableRow key={skill.id} hover className="h-11">
            {selectable ? (
              <TableCell>
                <Checkbox
                  checked={chosen.has(skill.id)}
                  label={t('skill.list.selectAria', { name: skill.name.length > 0 ? skill.name : skill.slug })}
                  onCheckedChange={(checked) => {
                    onSelect?.(skill.id, checked);
                  }}
                />
              </TableCell>
            ) : null}
            <TableCell className="max-w-[22rem]">
              <NameCell skill={skill} query={query} />
            </TableCell>
            <TableCell>
              <Badge tone={SKILL_STATUS_TONES[skill.status]} dot>
                {t(SKILL_STATUS_KEYS[skill.status])}
              </Badge>
            </TableCell>
            <TableCell>
              <span className="text-xs text-muted">{t(SKILL_SCOPE_KEYS[skill.scope])}</span>
            </TableCell>
            <TableCell align="right" numeric>
              <span className="text-xs text-muted">v{skill.version}</span>
            </TableCell>
            <TableCell align="right" numeric>
              <span className="text-xs text-muted">{skill.servedCount}</span>
            </TableCell>
            <TableCell>
              <span className="text-xs text-muted">
                {formatDateTimeShort(new Date(skill.updatedAt).toISOString())}
              </span>
            </TableCell>
            <TableCell align="center">
              <div className="flex justify-center">
                <Toggle
                  skill={skill}
                  busy={busyIds.has(skill.id)}
                  onToggle={(on) => {
                    onToggleEnabled(skill, on);
                  }}
                />
              </div>
            </TableCell>
            <TableCell align="right">
              <SkillRowActionButtons
                skill={skill}
                busy={busyIds.has(skill.id)}
                onOpen={actions.onOpen}
                onEdit={actions.onEdit}
                onState={actions.onState}
                onPin={actions.onPin}
                onShare={actions.onShare}
                onDelete={actions.onDelete}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
