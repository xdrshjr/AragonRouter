'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { ErrorState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import {
  createAgentGene,
  deleteAgentGene,
  getAgentGene,
  listMyKeys,
  promoteGeneToSkill,
  sendGeneFeedback,
  setAgentGeneStatus,
  updateAgentGene,
  ApiError,
} from '@/components/console/api';
import {
  draftFromGene,
  emptyGeneDraft,
  geneDraftToInput,
  isGeneDraftValid,
  type GeneDraft,
} from '@/components/console/agent/agent-drafts';
import { describeAgentFailure, FEEDBACK_KEYS } from '@/components/console/agent/agent-copy';
import type { Gene, GeneFeedbackKind, GeneTargetStatus } from '@/components/console/agent/agent-types';
import { GeneForm } from '@/components/console/agent/GeneForm';
import { GeneRevisions } from '@/components/console/agent/GeneRevisions';
import { GeneStatsPanel } from '@/components/console/agent/GeneStatsPanel';
import { useAgentQuery, useFailureToast } from '@/components/console/agent/use-agent-query';
import { useI18n } from '@/i18n/LocaleProvider';

/** Drawer id that means "create a gene". */
export const NEW_GENE = 'new';

type DrawerTab = 'content' | 'versions' | 'stats';
const FEEDBACK_ORDER: readonly GeneFeedbackKind[] = ['helped', 'misleading', 'not_applicable', 'outdated'];

export interface GeneDrawerProps {
  geneId: string;
  onClose: () => void;
  /** The list and the overview counters are stale: reload them. */
  onChanged: () => void;
}

function useGeneDraft(gene: Gene | null): [GeneDraft, (draft: GeneDraft) => void, boolean] {
  const [draft, setDraft] = useState<GeneDraft>(() => (gene ? draftFromGene(gene) : emptyGeneDraft()));
  useEffect(() => {
    if (gene) setDraft(draftFromGene(gene));
  }, [gene]);
  const dirty = gene !== null && JSON.stringify(draft) !== JSON.stringify(draftFromGene(gene));
  return [draft, setDraft, dirty];
}

/** Content, versions and statistics of one gene (or the creation form). */
export function GeneDrawer({ geneId, onClose, onChanged }: GeneDrawerProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const reportFailure = useFailureToast();
  const isNew = geneId === NEW_GENE;
  const query = useAgentQuery(
    (signal) => (isNew ? Promise.resolve(null) : getAgentGene(geneId, signal)),
    [geneId],
  );
  const keys = useAgentQuery((signal) => listMyKeys(signal), []);
  const gene = query.data;
  const [draft, setDraft, dirty] = useGeneDraft(gene);
  const [tab, setTab] = useState<DrawerTab>('content');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function run(work: () => Promise<void>): Promise<void> {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      if (error instanceof ApiError && error.code === 'AGENT_CONFLICT' && !isNew) setConflict(true);
      else reportFailure(error);
    } finally {
      setBusy(false);
    }
  }

  const save = (): Promise<void> =>
    run(async () => {
      if (isNew) {
        await createAgentGene(geneDraftToInput(draft));
        toast.push({ title: t('agent.gene.created'), tone: 'success' });
        onChanged();
        onClose();
        return;
      }
      if (!gene) return;
      await updateAgentGene(gene.id, { ...geneDraftToInput(draft), expectedRevision: gene.revision });
      toast.push({ title: t('agent.gene.saved'), tone: 'success' });
      setConflict(false);
      query.refresh();
      onChanged();
    });

  const changeStatus = (to: GeneTargetStatus, saveFirst = false): Promise<void> =>
    run(async () => {
      if (!gene) return;
      if (saveFirst && dirty) {
        await updateAgentGene(gene.id, { ...geneDraftToInput(draft), expectedRevision: gene.revision });
      }
      await setAgentGeneStatus(gene.id, to);
      toast.push({ title: t('agent.gene.statusChanged'), tone: 'success' });
      onChanged();
      if (to === 'published') query.refresh();
      else onClose();
    });

  /** Turn this skill gene into a draft skill: the way out of the learn loop (spec E §4.5). */
  const promote = (): Promise<void> =>
    run(async () => {
      if (!gene) return;
      const skill = await promoteGeneToSkill(gene.id);
      toast.push({ title: t('skill.promote.done', { slug: skill.slug }), tone: 'success' });
      // The pointer lives on the gene, so the drawer has to re-read it: otherwise the button
      // would still say "turn into a skill" for a gene that already is one.
      query.refresh();
      onChanged();
    });

  const feedback = (kind: GeneFeedbackKind): Promise<void> =>
    run(async () => {
      if (!gene) return;
      await sendGeneFeedback(gene.id, kind);
      toast.push({ title: t('agent.gene.feedbackThanks'), tone: 'success' });
      query.refresh();
      onChanged();
    });

  const remove = (): Promise<void> =>
    run(async () => {
      if (!gene) return;
      await deleteAgentGene(gene.id);
      toast.push({ title: t('agent.gene.deleted'), tone: 'success' });
      setConfirmDelete(false);
      onChanged();
      onClose();
    });

  const valid = isGeneDraftValid(draft);
  const footer = renderFooter();

  function renderFooter(): ReactNode {
    if (isNew) {
      return (
        <Button size="sm" disabled={!valid} loading={busy} loadingLabel={t('common.state.working')} onClick={() => void save()}>
          {t('agent.gene.create')}
        </Button>
      );
    }
    if (!gene) return null;
    const busyProps = { loading: busy, loadingLabel: t('common.state.working') };
    if (gene.status === 'candidate') {
      return (
        <>
          <Button size="sm" {...busyProps} onClick={() => void changeStatus('published', dirty)} disabled={!valid}>
            {dirty ? t('agent.gene.acceptEdited') : t('agent.gene.accept')}
          </Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void changeStatus('rejected')}>
            {t('agent.gene.reject')}
          </Button>
        </>
      );
    }
    return (
      <>
        <Button size="sm" {...busyProps} disabled={!dirty || !valid} onClick={() => void save()}>
          {t('agent.gene.save')}
        </Button>
        {gene.status === 'archived' ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void changeStatus('published')}>
            {t('agent.gene.restore')}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void changeStatus('archived')}>
            {t('agent.gene.archive')}
          </Button>
        )}
        {/* The learn loop has always produced `type: 'skill'` genes with a step skeleton and
            nowhere to put them; this is the way out (spec E §4.5). Publishing first is the
            server's rule, so the button only appears on a published gene. */}
        {gene.status === 'published' && gene.type === 'skill' ? (
          gene.promotedSkillId === null ? (
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => void promote()}>
              {t('skill.promote.action')}
            </Button>
          ) : (
            <Badge tone="success">{t('skill.promote.already')}</Badge>
          )
        ) : null}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmDelete(true)}>
          {t('agent.gene.delete')}
        </Button>
      </>
    );
  }

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        busy={busy}
        title={isNew ? t('agent.gene.titleNew') : (gene?.name ?? t('agent.gene.titleEdit'))}
        description={isNew ? t('agent.gene.descriptionNew') : undefined}
        footer={footer}
      >
        {query.loading ? (
          <div role="status">
            <LoadingBlock label={t('common.state.loading')} />
          </div>
        ) : null}
        {query.error ? (
          <ErrorState
            compact
            message={describeAgentFailure(t, query.error)}
            action={
              <Button size="sm" variant="secondary" onClick={query.refresh}>
                {t('agent.page.retry')}
              </Button>
            }
          />
        ) : null}
        {!query.loading && !query.error && (isNew || gene) ? (
          <div className="space-y-4">
            {!isNew ? (
              <Tabs
                size="sm"
                label={t('agent.gene.tabsLabel')}
                value={tab}
                onChange={setTab}
                items={[
                  { value: 'content', label: t('agent.gene.tabContent') },
                  { value: 'versions', label: t('agent.gene.tabVersions') },
                  { value: 'stats', label: t('agent.gene.tabStats') },
                ]}
              />
            ) : null}
            {conflict ? (
              <div role="alert" className="space-y-2 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] p-3 text-xs leading-5">
                <p className="font-medium text-text">{t('agent.gene.conflictTitle')}</p>
                <p className="text-muted">{t('agent.gene.conflictBody')}</p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setConflict(false);
                    query.refresh();
                  }}
                >
                  {t('agent.gene.reload')}
                </Button>
              </div>
            ) : null}
            {tab === 'content' || isNew ? (
              <ContentTab
                gene={gene}
                draft={draft}
                onDraft={setDraft}
                keys={keys.data ?? []}
                busy={busy}
                onFeedback={(kind) => void feedback(kind)}
              />
            ) : null}
            {!isNew && gene && tab === 'versions' ? (
              <GeneRevisions
                gene={gene}
                onRestored={() => {
                  query.refresh();
                  onChanged();
                }}
              />
            ) : null}
            {!isNew && gene && tab === 'stats' ? <GeneStatsPanel gene={gene} /> : null}
          </div>
        ) : null}
      </Drawer>
      <ConfirmDialog
        open={confirmDelete}
        title={t('agent.gene.deleteTitle')}
        description={t('agent.gene.deleteBody')}
        confirmLabel={t('agent.gene.delete')}
        destructive
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </>
  );
}

interface ContentTabProps {
  gene: Gene | null;
  draft: GeneDraft;
  onDraft: (draft: GeneDraft) => void;
  keys: Parameters<typeof GeneForm>[0]['keys'];
  busy: boolean;
  onFeedback: (kind: GeneFeedbackKind) => void;
}

function ContentTab({ gene, draft, onDraft, keys, busy, onFeedback }: ContentTabProps): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-4">
      {gene?.status === 'candidate' ? (
        <div className="space-y-1 rounded-md border border-border bg-surface-2 p-3 text-xs leading-5">
          <p className="text-text">{t('agent.gene.candidateNotice')}</p>
          {gene.why ? <p className="text-muted">{t('agent.inbox.why', { why: gene.why })}</p> : null}
        </div>
      ) : null}
      {gene?.trust === 'agent' && gene.status !== 'candidate' ? (
        <Badge tone="info">{t('agent.gene.learnedBadge')}</Badge>
      ) : null}
      <GeneForm draft={draft} onChange={onDraft} keys={keys} disabled={busy} typeLocked={gene !== null} />
      {gene?.status === 'published' ? (
        <fieldset className="space-y-2 border-t border-border pt-3">
          <legend className="text-xs font-medium text-text">{t('agent.gene.feedbackLabel')}</legend>
          <div className="flex flex-wrap gap-2">
            {FEEDBACK_ORDER.map((kind) => (
              <Button key={kind} size="sm" variant="secondary" disabled={busy} onClick={() => onFeedback(kind)}>
                {t(FEEDBACK_KEYS[kind])}
              </Button>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
