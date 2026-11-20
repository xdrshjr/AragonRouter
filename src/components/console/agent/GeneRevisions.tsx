'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock } from '@/components/ui/Spinner';
import { listGeneRevisions, restoreGeneRevision } from '@/components/console/api';
import { describeAgentFailure } from '@/components/console/agent/agent-copy';
import type { Gene, GeneRevision } from '@/components/console/agent/agent-types';
import { diffLines, hasDifference, isoOf, type DiffLine } from '@/components/console/agent/agent-view';
import { useAgentQuery, useFailureToast } from '@/components/console/agent/use-agent-query';
import { formatDateTimeShort } from '@/components/console/format';
import { cn } from '@/components/ui/cn';
import { useToast } from '@/components/ui/Toast';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';

const ACTOR_KEYS: Readonly<Record<GeneRevision['actor'], MessageKey>> = {
  user: 'agent.gene.revisionActorUser',
  learner: 'agent.gene.revisionActorLearner',
  maintenance: 'agent.gene.revisionActorMaintenance',
};

function DiffView({ lines }: { lines: readonly DiffLine[] }): ReactNode {
  const { t } = useI18n();
  return (
    <pre className="mono max-h-64 overflow-auto rounded-md border border-border bg-surface-2 p-2 text-[11px] leading-5">
      {lines.map((line, index) => (
        <span
          key={`${index}-${line.kind}`}
          data-diff={line.kind}
          className={cn(
            'block whitespace-pre-wrap break-words px-1',
            line.kind === 'add' && 'bg-[color:var(--brand-soft)] text-brand',
            line.kind === 'remove' && 'bg-[color:var(--danger-soft)] text-[color:var(--danger-text)]',
          )}
        >
          <span className="sr-only">
            {line.kind === 'add' ? t('agent.gene.diffAdded') : line.kind === 'remove' ? t('agent.gene.diffRemoved') : ''}
          </span>
          <span aria-hidden="true">{line.kind === 'add' ? '+ ' : line.kind === 'remove' ? '- ' : '  '}</span>
          {line.text || ' '}
        </span>
      ))}
    </pre>
  );
}

export interface GeneRevisionsProps {
  gene: Gene;
  /** Called with the gene that results from a restore. */
  onRestored: (gene: Gene) => void;
}

/** The last ten versions; selecting one shows its line diff against the current text. */
export function GeneRevisions({ gene, onRestored }: GeneRevisionsProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const query = useAgentQuery((signal) => listGeneRevisions(gene.id, signal), [gene.id, gene.revision]);
  const [selected, setSelected] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(false);
  const revisions = (query.data ?? []).filter((entry) => entry.revision !== gene.revision);
  const chosen = revisions.find((entry) => entry.revision === selected) ?? null;
  const diff = useMemo(
    () => (chosen ? diffLines(chosen.body, gene.body) : []),
    [chosen, gene.body],
  );

  async function restore(revision: number): Promise<void> {
    setRestoring(true);
    try {
      const restored = await restoreGeneRevision(gene.id, revision);
      toast.push({ title: t('agent.gene.revisionRestored'), tone: 'success' });
      setSelected(null);
      onRestored(restored);
    } catch (error) {
      reportFailure(error);
    } finally {
      setRestoring(false);
    }
  }

  if (query.loading) {
    return (
      <div role="status">
        <LoadingBlock label={t('common.state.loading')} />
      </div>
    );
  }
  if (query.error) {
    return (
      <ErrorState
        compact
        message={describeAgentFailure(t, query.error)}
        action={
          <Button size="sm" variant="secondary" onClick={query.refresh}>
            {t('agent.page.retry')}
          </Button>
        }
      />
    );
  }
  return (
    <div className="space-y-3">
      <h4 className="text-xs font-semibold text-text">{t('agent.gene.revisionsTitle')}</h4>
      <p className="flex items-center gap-2 text-xs text-muted">
        <Badge tone="brand">{t('agent.gene.revisionCurrent')}</Badge>
        {t('agent.gene.revisionNumber', { number: gene.revision })}
      </p>
      {revisions.length === 0 ? (
        <p className="text-xs leading-5 text-muted">{t('agent.gene.revisionsEmpty')}</p>
      ) : (
        <ul className="space-y-1.5">
          {revisions.map((entry) => (
            <li key={entry.revision}>
              <button
                type="button"
                aria-pressed={selected === entry.revision}
                onClick={() => setSelected(selected === entry.revision ? null : entry.revision)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand',
                  selected === entry.revision ? 'border-brand bg-[color:var(--brand-soft)]' : 'border-border hover:bg-surface-2',
                )}
              >
                <span className="font-medium text-text">
                  {t('agent.gene.revisionNumber', { number: entry.revision })}
                </span>
                <span className="text-muted">
                  {t(ACTOR_KEYS[entry.actor])} {'·'} {formatDateTimeShort(isoOf(entry.createdAt))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {chosen ? (
        <div className="space-y-2">
          <p className="text-xs font-medium text-text">{t('agent.gene.diffTitle')}</p>
          {hasDifference(diff) ? (
            <DiffView lines={diff} />
          ) : (
            <p className="text-xs text-muted">{t('agent.gene.diffNone')}</p>
          )}
          <Button
            size="sm"
            variant="secondary"
            loading={restoring}
            loadingLabel={t('common.state.working')}
            onClick={() => {
              void restore(chosen.revision);
            }}
          >
            {t('agent.gene.revisionRestore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
