'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Activity } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { listAgentRuns } from '@/components/console/api';
import { ActivityRow } from '@/components/console/agent/ActivityRow';
import {
  describeAgentFailure,
  RUN_KIND_KEYS,
  RUN_KINDS,
  RUN_STATUS_KEYS,
  RUN_STATUSES,
} from '@/components/console/agent/agent-copy';
import type { RunKind, RunStatus } from '@/components/console/agent/agent-types';
import { groupRunsByDay } from '@/components/console/agent/agent-view';
import { useCursorList } from '@/components/console/agent/use-agent-query';
import { useNow } from '@/components/console/use-now';
import { useI18n } from '@/i18n/LocaleProvider';

const PAGE_SIZE = 30;

/** The day-grouped activity timeline with type and status filters. */
export function ActivityTab(): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const [kind, setKind] = useState<RunKind | ''>('');
  const [status, setStatus] = useState<RunStatus | ''>('');
  const list = useCursorList(
    (cursor, signal) => listAgentRuns({ kind, status, cursor, limit: PAGE_SIZE }, signal),
    [kind, status],
  );
  const groups = useMemo(() => groupRunsByDay(list.items, now), [list.items, now]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Select
          aria-label={t('agent.activity.kindLabel')}
          value={kind}
          onChange={(event) => setKind(event.target.value as RunKind | '')}
          options={[
            { value: '', label: t('agent.activity.allKinds') },
            ...RUN_KINDS.map((value) => ({ value, label: t(RUN_KIND_KEYS[value]) })),
          ]}
        />
        <Select
          aria-label={t('agent.activity.statusLabel')}
          value={status}
          onChange={(event) => setStatus(event.target.value as RunStatus | '')}
          options={[
            { value: '', label: t('agent.activity.allStatuses') },
            ...RUN_STATUSES.map((value) => ({ value, label: t(RUN_STATUS_KEYS[value]) })),
          ]}
        />
      </div>
      {list.loading ? (
        <div role="status">
          <LoadingBlock label={t('common.state.loading')} />
        </div>
      ) : null}
      {!list.loading && list.error ? (
        <ErrorState
          title={t('agent.activity.loadFailedTitle')}
          message={describeAgentFailure(t, list.error)}
          action={
            <Button size="sm" variant="secondary" onClick={list.refresh}>
              {t('agent.page.retry')}
            </Button>
          }
        />
      ) : null}
      {!list.loading && !list.error && groups.length === 0 ? (
        <EmptyState
          icon={<Activity size={18} />}
          title={t('agent.activity.emptyTitle')}
          description={t('agent.activity.emptyBody')}
        />
      ) : null}
      {groups.map((group) => (
        <section key={group.key} aria-label={group.key} className="space-y-1">
          <h3 className="label-caps">
            {group.relative === 'today'
              ? t('agent.activity.today')
              : group.relative === 'yesterday'
                ? t('agent.activity.yesterday')
                : group.key}
          </h3>
          <ul className="divide-y divide-border rounded-lg border border-border bg-surface px-4">
            {group.runs.map((run) => (
              <ActivityRow key={run.id} run={run} />
            ))}
          </ul>
        </section>
      ))}
      {list.hasMore ? (
        <div className="flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            onClick={list.loadMore}
            loading={list.loadingMore}
            loadingLabel={t('common.state.working')}
          >
            {t('agent.activity.loadMore')}
          </Button>
        </div>
      ) : null}
      <p className="text-[11px] leading-4 text-muted">{t('agent.activity.footnote')}</p>
    </div>
  );
}
