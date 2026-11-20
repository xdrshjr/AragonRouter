'use client';

import type { ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/Table';
import type { Memory, MemoryLoad, MemorySource } from '@/components/console/agent/agent-types';
import { isoOf } from '@/components/console/agent/agent-view';
import { formatRelativeIn } from '@/components/console/time-copy';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const LOAD_KEYS: Readonly<Record<MemoryLoad, MessageKey>> = {
  pinned: 'agent.memories.loadPinned',
  auto: 'agent.memories.loadAuto',
  manual: 'agent.memories.loadManual',
};

const SOURCE_KEYS: Readonly<Record<MemorySource, MessageKey>> = {
  user: 'agent.memories.sourceUser',
  command: 'agent.memories.sourceCommand',
  agent: 'agent.memories.sourceAgent',
  import: 'agent.memories.sourceImport',
};

export interface MemoryListProps {
  rows: readonly Memory[];
  onOpen: (memory: Memory) => void;
}

function TitleCell({ memory, onOpen }: { memory: Memory; onOpen: (memory: Memory) => void }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="min-w-0 max-w-[26rem]">
      <button
        type="button"
        aria-label={t('agent.memories.openRow', { title: memory.title })}
        onClick={() => onOpen(memory)}
        className="block max-w-full truncate text-left font-medium text-text hover:text-brand focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
      >
        {memory.title}
      </button>
      {memory.summary ? <p className="truncate text-xs text-muted">{memory.summary}</p> : null}
    </div>
  );
}

/** Table from 640 px up, cards below it. A disabled memory is marked "Off". */
export function MemoryList({ rows, onOpen }: MemoryListProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const updated = (memory: Memory): string => formatRelativeIn(t, isoOf(memory.updatedAt), now);
  const loadBadge = (memory: Memory): ReactNode => (
    <>
      <Badge tone={memory.load === 'pinned' ? 'brand' : 'neutral'}>{t(LOAD_KEYS[memory.load])}</Badge>
      {memory.enabled ? null : (
        <Badge tone="warning" className="ml-1">
          {t('agent.memories.disabledMark')}
        </Badge>
      )}
    </>
  );
  return (
    <>
      <ul className="space-y-2 sm:hidden">
        {rows.map((memory) => (
          <li key={memory.id} className="space-y-2 rounded-lg border border-border bg-surface p-3">
            <TitleCell memory={memory} onOpen={onOpen} />
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
              {loadBadge(memory)}
              <span>{t(SOURCE_KEYS[memory.source])}</span>
              <span aria-hidden="true">{'·'}</span>
              <span>{updated(memory)}</span>
            </div>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-hidden rounded-lg border border-border bg-surface sm:block">
        <Table minWidth={640} caption={t('agent.memories.tableCaption')}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('agent.memories.colTitle')}</TableHead>
              <TableHead>{t('agent.memories.colLoad')}</TableHead>
              <TableHead>{t('agent.memories.colSource')}</TableHead>
              <TableHead>{t('agent.memories.colUpdated')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((memory) => (
              <TableRow key={memory.id} hover>
                <TableCell>
                  <TitleCell memory={memory} onOpen={onOpen} />
                </TableCell>
                <TableCell className="whitespace-nowrap">{loadBadge(memory)}</TableCell>
                <TableCell className="text-xs text-muted">{t(SOURCE_KEYS[memory.source])}</TableCell>
                <TableCell className="whitespace-nowrap text-xs text-muted">{updated(memory)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
