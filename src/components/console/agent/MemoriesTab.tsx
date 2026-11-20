'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { Download, NotebookPen, Plus, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { EmptyState, ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { createAgentMemory, exportAgentMemories, listAgentMemories } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { Memory, TransferFormat } from '@/components/console/agent/agent-types';
import { pinnedCount, quickMemoryTitle } from '@/components/console/agent/agent-view';
import { MemoryDrawer } from '@/components/console/agent/MemoryDrawer';
import { MemoryList } from '@/components/console/agent/MemoryList';
import { MemoryTransfer } from '@/components/console/agent/MemoryTransfer';
import { useCursorList, useFailureToast } from '@/components/console/agent/use-agent-query';
import { saveBlob } from '@/components/console/providers/use-csv-export';
import { useI18n } from '@/i18n/LocaleProvider';

const PAGE_SIZE = 50;

export interface MemoriesTabProps {
  onChanged: () => void;
}

type DrawerState = { memory: Memory | null } | null;

interface QuickAddProps {
  onAdded: () => void;
}

/** One line, Enter saves: the lowest-friction way to write a memory. */
function QuickAdd({ onAdded }: QuickAddProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    const body = text.trim();
    if (body.length === 0 || busy) return;
    setBusy(true);
    try {
      await createAgentMemory({ title: quickMemoryTitle(body), body, load: 'auto' });
      setText('');
      toast.push({ title: t('agent.memories.quickAdded'), tone: 'success' });
      onAdded();
    } catch (error) {
      reportFailure(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-1.5">
      <div className="flex gap-2">
        <Input
          aria-label={t('agent.memories.quickAddLabel')}
          placeholder={t('agent.memories.quickAddPlaceholder')}
          value={text}
          maxLength={4000}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" size="md" disabled={text.trim().length === 0} loading={busy} loadingLabel={t('common.state.working')}>
          {t('agent.memories.quickAddSubmit')}
        </Button>
      </div>
      <p className="text-[11px] leading-4 text-muted">{t('agent.memories.quickAddHint')}</p>
    </form>
  );
}

/** Quick add, list, drawer, import and export. Pending memories live in the inbox, not here. */
export function MemoriesTab({ onChanged }: MemoriesTabProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState<TransferFormat | null>(null);
  const list = useCursorList(
    (cursor, signal) => listAgentMemories({ cursor, limit: PAGE_SIZE }, signal),
    [],
  );
  const reload = (): void => {
    list.refresh();
    onChanged();
  };

  async function download(format: TransferFormat): Promise<void> {
    setExporting(format);
    try {
      const file = await exportAgentMemories(format);
      saveBlob(file.blob, file.filename ?? `memories.${format === 'json' ? 'json' : 'md'}`);
      toast.push({ title: t('agent.memories.exported'), tone: 'success' });
    } catch (error) {
      reportFailure(error);
    } finally {
      setExporting(null);
    }
  }

  return (
    <div className="space-y-4">
      <QuickAdd onAdded={reload} />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" leftIcon={<Plus size={14} aria-hidden="true" />} onClick={() => setDrawer({ memory: null })}>
          {t('agent.memories.new')}
        </Button>
        <Button size="sm" variant="secondary" leftIcon={<Upload size={14} aria-hidden="true" />} onClick={() => setImporting(true)}>
          {t('agent.memories.import')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Download size={14} aria-hidden="true" />}
          loading={exporting === 'json'}
          loadingLabel={t('common.state.working')}
          onClick={() => void download('json')}
        >
          {t('agent.memories.exportJson')}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          leftIcon={<Download size={14} aria-hidden="true" />}
          loading={exporting === 'markdown'}
          loadingLabel={t('common.state.working')}
          onClick={() => void download('markdown')}
        >
          {t('agent.memories.exportMarkdown')}
        </Button>
      </div>
      {list.loading ? (
        <div role="status">
          <LoadingBlock label={t('common.state.loading')} />
        </div>
      ) : null}
      {!list.loading && list.error ? (
        <ErrorState
          title={t('agent.memories.loadFailedTitle')}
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
          icon={<NotebookPen size={18} />}
          title={t('agent.memories.emptyTitle')}
          description={t('agent.memories.emptyBody')}
        />
      ) : null}
      {list.items.length > 0 ? (
        <MemoryList rows={list.items} onOpen={(memory) => setDrawer({ memory })} />
      ) : null}
      {list.hasMore ? (
        <div className="flex justify-center">
          <Button variant="secondary" size="sm" onClick={list.loadMore} loading={list.loadingMore} loadingLabel={t('common.state.working')}>
            {t('agent.memories.loadMore')}
          </Button>
        </div>
      ) : null}
      {drawer ? (
        <MemoryDrawer
          memory={drawer.memory}
          pinned={pinnedCount(list.items)}
          onClose={() => setDrawer(null)}
          onChanged={reload}
        />
      ) : null}
      <MemoryTransfer open={importing} onClose={() => setImporting(false)} onImported={reload} />
    </div>
  );
}
