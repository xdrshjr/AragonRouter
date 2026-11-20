'use client';

import { useState, type ReactNode } from 'react';
import { Inbox as InboxIcon } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { getAgentInbox, resolveInboxItem, type InboxEdits } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { InboxItem } from '@/components/console/agent/agent-types';
import { selectionKey, toggleSelection } from '@/components/console/agent/agent-view';
import { InboxCard } from '@/components/console/agent/InboxCard';
import { InboxEditDialog } from '@/components/console/agent/InboxEditDialog';
import { notifyAgentInboxChanged } from '@/components/console/me/use-agent-inbox-count';
import { useAgentQuery, useFailureToast } from '@/components/console/agent/use-agent-query';
import { useI18n } from '@/i18n/LocaleProvider';

const INBOX_LIMIT = 100;

export interface InboxTabProps {
  onChanged: () => void;
}

interface BatchOutcome {
  ok: number;
  failed: number;
  firstError: unknown;
}

async function resolveAll(
  items: readonly InboxItem[],
  action: 'accept' | 'reject',
  edits?: InboxEdits,
): Promise<BatchOutcome> {
  const settled = await Promise.allSettled(
    items.map((item) => resolveInboxItem(item.kind, item.id, action, edits)),
  );
  const failures = settled.filter((entry): entry is PromiseRejectedResult => entry.status === 'rejected');
  return { ok: settled.length - failures.length, failed: failures.length, firstError: failures[0]?.reason };
}

/** What the Agent learned, waiting for you: accept, edit and accept, or reject, one by one or in bulk. */
export function InboxTab({ onChanged }: InboxTabProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const query = useAgentQuery((signal) => getAgentInbox(INBOX_LIMIT, signal), []);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<InboxItem | null>(null);
  const items = query.data?.items ?? [];
  const chosen = items.filter((item) => selected.has(selectionKey(item.kind, item.id)));

  async function apply(targets: readonly InboxItem[], action: 'accept' | 'reject', edits?: InboxEdits): Promise<void> {
    setBusy(true);
    const outcome = await resolveAll(targets, action, edits);
    setBusy(false);
    setEditing(null);
    setSelected(new Set());
    if (outcome.failed === 0) {
      const single = targets.length === 1;
      toast.push({
        title: single ? t(action === 'accept' ? 'agent.inbox.accepted' : 'agent.inbox.rejected') : t('agent.inbox.batchDone', { ok: outcome.ok, failed: 0 }),
        tone: 'success',
      });
    } else if (targets.length === 1) {
      reportFailure(outcome.firstError);
    } else {
      toast.push({
        title: t('agent.inbox.batchDone', { ok: outcome.ok, failed: outcome.failed }),
        description: describeAgentFailure(t, outcome.firstError),
        tone: 'warning',
      });
    }
    query.refresh();
    onChanged();
    notifyAgentInboxChanged();
  }

  if (query.loading) {
    return (
      <div role="status">
        <LoadingBlock label={t('common.state.loading')} />
      </div>
    );
  }
  if (query.error || !query.data) {
    return (
      <ErrorState
        title={t('agent.inbox.loadFailedTitle')}
        message={describeAgentFailure(t, query.error)}
        action={
          <Button size="sm" variant="secondary" onClick={query.refresh}>
            {t('agent.page.retry')}
          </Button>
        }
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        icon={<InboxIcon size={18} />}
        title={t('agent.inbox.emptyTitle')}
        description={t('agent.inbox.emptyBody')}
      />
    );
  }
  const allSelected = chosen.length === items.length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Checkbox
          label={t('agent.inbox.selectAll')}
          checked={allSelected}
          indeterminate={chosen.length > 0 && !allSelected}
          disabled={busy}
          onCheckedChange={(checked) =>
            setSelected(checked ? new Set(items.map((item) => selectionKey(item.kind, item.id))) : new Set())
          }
        />
        {chosen.length > 0 ? (
          <>
            <span className="text-xs text-muted">{t('agent.inbox.selectedCount', { count: chosen.length })}</span>
            <Button size="sm" disabled={busy} onClick={() => void apply(chosen, 'accept')}>
              {t('agent.inbox.acceptSelected')}
            </Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void apply(chosen, 'reject')}>
              {t('agent.inbox.rejectSelected')}
            </Button>
          </>
        ) : null}
      </div>
      <ul className="space-y-3">
        {items.map((item) => (
          <InboxCard
            key={selectionKey(item.kind, item.id)}
            item={item}
            busy={busy}
            selected={selected.has(selectionKey(item.kind, item.id))}
            onSelect={() => setSelected((current) => toggleSelection(current, selectionKey(item.kind, item.id)))}
            onAccept={() => void apply([item], 'accept')}
            onEdit={() => setEditing(item)}
            onReject={() => void apply([item], 'reject')}
          />
        ))}
      </ul>
      <p className="text-[11px] leading-4 text-muted">{t('agent.inbox.footnote')}</p>
      <InboxEditDialog
        key={editing ? selectionKey(editing.kind, editing.id) : 'none'}
        item={editing}
        busy={busy}
        onClose={() => setEditing(null)}
        onSubmit={(item, edits) => void apply([item], 'accept', edits)}
      />
    </div>
  );
}
