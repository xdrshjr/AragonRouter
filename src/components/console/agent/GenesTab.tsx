'use client';

import { useState, type ReactNode } from 'react';
import { Dna, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/Select';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { listAgentGenes } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import { GeneDrawer, NEW_GENE } from '@/components/console/agent/GeneDrawer';
import { GeneTransfer } from '@/components/console/agent/GeneTransfer';
import { GeneTable } from '@/components/console/agent/GeneTable';
import { useCursorList, useDebouncedValue } from '@/components/console/agent/use-agent-query';
import { useI18n } from '@/i18n/LocaleProvider';

type StatusFilter = 'published' | 'candidate' | 'archived';
const PAGE_SIZE = 30;

export interface GenesTabProps {
  /** The overview counters are stale (a gene was created, accepted, archived, deleted). */
  onChanged: () => void;
  /** Show the inbox tab (where imported genes wait). */
  onOpenInbox?: () => void;
}

/** Search, filters, the gene table and the drawer that edits one gene. */
export function GenesTab({ onChanged, onOpenInbox }: GenesTabProps): ReactNode {
  const { t } = useI18n();
  const [status, setStatus] = useState<StatusFilter>('published');
  const [type, setType] = useState('');
  const [scope, setScope] = useState('');
  const [search, setSearch] = useState('');
  const query = useDebouncedValue(search.trim(), 300);
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useCursorList(
    (cursor, signal) => listAgentGenes({ status, type, scope, q: query, cursor, limit: PAGE_SIZE }, signal),
    [status, type, scope, query],
  );
  const filtered = type !== '' || scope !== '' || query !== '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          size="sm"
          label={t('agent.genes.statusLabel')}
          value={status}
          onChange={setStatus}
          items={[
            { value: 'published', label: t('agent.genes.statusPublished') },
            { value: 'candidate', label: t('agent.genes.statusCandidate') },
            { value: 'archived', label: t('agent.genes.statusArchived') },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <GeneTransfer
            onImported={() => {
              list.refresh();
              onChanged();
            }}
            onOpenInbox={() => onOpenInbox?.()}
          />
          <Button size="sm" leftIcon={<Plus size={14} aria-hidden="true" />} onClick={() => setOpenId(NEW_GENE)}>
            {t('agent.genes.new')}
          </Button>
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <Input
          type="search"
          aria-label={t('agent.genes.searchLabel')}
          placeholder={t('agent.genes.searchPlaceholder')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <Select
          aria-label={t('agent.genes.typeLabel')}
          value={type}
          onChange={(event) => setType(event.target.value)}
          options={[
            { value: '', label: t('agent.genes.typeAll') },
            { value: 'knowledge', label: t('agent.genes.typeKnowledge') },
            { value: 'skill', label: t('agent.genes.typeSkill') },
          ]}
        />
        <Select
          aria-label={t('agent.genes.scopeLabel')}
          value={scope}
          onChange={(event) => setScope(event.target.value)}
          options={[
            { value: '', label: t('agent.genes.scopeAll') },
            { value: 'user', label: t('agent.genes.scopeUser') },
            { value: 'key', label: t('agent.genes.scopeKey') },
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
          title={t('agent.genes.loadFailedTitle')}
          message={describeAgentFailure(t, list.error)}
          action={
            <Button size="sm" variant="secondary" onClick={list.refresh}>
              {t('agent.page.retry')}
            </Button>
          }
        />
      ) : null}
      {!list.loading && !list.error && list.items.length === 0 ? (
        <EmptyState
          icon={<Dna size={18} />}
          title={filtered ? t('agent.genes.emptyFilteredTitle') : t('agent.genes.emptyTitle')}
          description={filtered ? t('agent.genes.emptyFilteredBody') : t('agent.genes.emptyBody')}
          action={
            filtered ? undefined : (
              <Button size="sm" onClick={() => setOpenId(NEW_GENE)}>
                {t('agent.genes.new')}
              </Button>
            )
          }
        />
      ) : null}
      {list.items.length > 0 ? <GeneTable rows={list.items} onOpen={setOpenId} /> : null}
      {list.hasMore ? (
        <div className="flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            onClick={list.loadMore}
            loading={list.loadingMore}
            loadingLabel={t('common.state.working')}
          >
            {t('agent.genes.loadMore')}
          </Button>
        </div>
      ) : null}
      {openId ? (
        <GeneDrawer
          geneId={openId}
          onClose={() => setOpenId(null)}
          onChanged={() => {
            list.refresh();
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}
