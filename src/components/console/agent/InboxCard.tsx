'use client';

import { useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { SIGNAL_KEYS } from '@/components/console/agent/agent-copy';
import type { InboxItem } from '@/components/console/agent/agent-types';
import { useI18n } from '@/i18n/LocaleProvider';

/** Longer previews are folded behind "Show more". */
const FOLD_AT = 160;

export interface InboxCardProps {
  item: InboxItem;
  selected: boolean;
  busy: boolean;
  onSelect: (selected: boolean) => void;
  onAccept: () => void;
  onEdit: () => void;
  onReject: () => void;
}

/** One thing the Agent learned, waiting for a decision. */
export function InboxCard({ item, selected, busy, onSelect, onAccept, onEdit, onReject }: InboxCardProps): ReactNode {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const foldable = item.preview.length > FOLD_AT;
  const shown = foldable && !expanded ? `${item.preview.slice(0, FOLD_AT).trimEnd()}…` : item.preview;
  return (
    <li
      data-inbox-kind={item.kind}
      className="space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex items-start gap-3">
        <Checkbox
          label={t('agent.inbox.selectItem', { name: item.name })}
          checked={selected}
          disabled={busy}
          onCheckedChange={onSelect}
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone={item.kind === 'gene' ? 'info' : 'neutral'}>
              {item.kind === 'gene' ? t('agent.inbox.kindGene') : t('agent.inbox.kindMemory')}
            </Badge>
            {item.signal ? <Badge tone="brand">{t(SIGNAL_KEYS[item.signal])}</Badge> : null}
          </div>
          <h4 className="break-words text-sm font-medium text-text">{item.name}</h4>
          {item.why ? <p className="text-xs leading-5 text-muted">{t('agent.inbox.why', { why: item.why })}</p> : null}
          <p className="whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2.5 text-xs leading-5 text-text">
            {shown}
          </p>
          {foldable ? (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((current) => !current)}
              className="text-xs text-brand hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"
            >
              {expanded ? t('agent.inbox.collapse') : t('agent.inbox.expand')}
            </button>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-2 pl-7">
        <Button size="sm" disabled={busy} onClick={onAccept}>
          {t('agent.inbox.accept')}
        </Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={onEdit}>
          {t('agent.inbox.acceptEdited')}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onReject}>
          {t('agent.inbox.reject')}
        </Button>
      </div>
    </li>
  );
}
