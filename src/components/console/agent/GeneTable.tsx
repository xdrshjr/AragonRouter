'use client';

import type { ReactNode } from 'react';
import { Pin } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import type { GeneListItem } from '@/components/console/agent/agent-types';
import { isoOf } from '@/components/console/agent/agent-view';
import { formatNumber } from '@/components/console/format';
import { formatRelativeIn } from '@/components/console/time-copy';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

export interface GeneTableProps {
  rows: readonly GeneListItem[];
  onOpen: (id: string) => void;
}

function TypeBadge({ gene }: { gene: GeneListItem }): ReactNode {
  const { t } = useI18n();
  return (
    <Badge tone={gene.type === 'skill' ? 'info' : 'neutral'}>
      {gene.type === 'skill' ? t('agent.genes.typeSkill') : t('agent.genes.typeKnowledge')}
    </Badge>
  );
}

function scopeLabel(gene: GeneListItem, allKeys: string): string {
  return gene.scope.kind === 'key' ? (gene.scope.keyName ?? gene.scope.keyId ?? allKeys) : allKeys;
}

function NameCell({ gene, onOpen }: { gene: GeneListItem; onOpen: (id: string) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="min-w-0 max-w-[22rem]">
      <button
        type="button"
        aria-label={t('agent.genes.openRow', { name: gene.name })}
        onClick={() => onOpen(gene.id)}
        className="flex max-w-full items-center gap-1.5 truncate text-left font-medium text-text hover:text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
      >
        {gene.pinned ? (
          <Pin size={12} aria-label={t('agent.genes.pinnedMark')} className="shrink-0 text-brand" />
        ) : null}
        <span className="truncate">{gene.name}</span>
      </button>
      {gene.purpose ? <p className="truncate text-xs text-muted">{gene.purpose}</p> : null}
      {gene.needsReview ? (
        <Badge tone="warning" size="sm" className="mt-1">
          {t('agent.genes.needsReview')}
        </Badge>
      ) : null}
    </div>
  );
}

/** Table from 640 px up, one card per gene below it. */
export function GeneTable({ rows, onOpen }: GeneTableProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const updated = (gene: GeneListItem): string => formatRelativeIn(t, isoOf(gene.updatedAt), now);
  return (
    <>
      <ul className="space-y-2 sm:hidden">
        {rows.map((gene) => (
          <li key={gene.id} className="space-y-2 rounded-lg border border-border bg-surface p-3">
            <NameCell gene={gene} onOpen={onOpen} />
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
              <TypeBadge gene={gene} />
              <span>{scopeLabel(gene, t('agent.gene.scopeAllKeys'))}</span>
              <span aria-hidden="true">{'·'}</span>
              <span>{updated(gene)}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-hidden rounded-lg border border-border bg-surface sm:block">
        <Table minWidth={760} caption={t('agent.genes.tableCaption')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('agent.genes.colName')}</TableHead>
              <TableHead>{t('agent.genes.colType')}</TableHead>
              <TableHead>{t('agent.genes.colScope')}</TableHead>
              <TableHead>{t('agent.genes.colSource')}</TableHead>
              <TableHead align="right">{t('agent.genes.colUsed')}</TableHead>
              <TableHead>{t('agent.genes.colFeedback')}</TableHead>
              <TableHead>{t('agent.genes.colUpdated')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((gene) => (
              <TableRow key={gene.id} hover>
                <TableCell>
                  <NameCell gene={gene} onOpen={onOpen} />
                </TableCell>
                <TableCell>
                  <TypeBadge gene={gene} />
                </TableCell>
                <TableCell className="text-xs text-muted">
                  {scopeLabel(gene, t('agent.gene.scopeAllKeys'))}
                </TableCell>
                <TableCell className="text-xs text-muted">
                  {gene.trust === 'agent' ? t('agent.genes.sourceAgent') : t('agent.genes.sourceHuman')}
                </TableCell>
                <TableCell align="right" numeric className="text-muted">
                  {formatNumber(gene.stats.served)}
                </TableCell>
                <TableCell numeric className="whitespace-nowrap text-xs text-muted">
                  {formatNumber(gene.stats.helped)} / {formatNumber(gene.stats.misleading)}
                </TableCell>
                <TableCell className="whitespace-nowrap text-xs text-muted">{updated(gene)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
