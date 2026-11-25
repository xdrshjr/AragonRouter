'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Archive, CheckCircle2, Link2, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { Drawer } from '@/components/ui/Drawer';
import { ErrorState } from '@/components/ui/EmptyState';
import { LoadingBlock, Spinner } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import {
  clearAdminSkillFlag,
  clearMySkillFlag,
  deleteAdminSkillFile,
  deleteMySkillFile,
  getAdminSkill,
  getMySkill,
  isAbortError,
  offerMySkill,
  rateAdminSkill,
  rateMySkill,
  type SkillFeedbackOutcome,
  type SkillFeedbackVerdict,
  putAdminSkillFile,
  putMySkillFile,
  restoreAdminSkillRevision,
  restoreMySkillRevision,
  setAdminSkillState,
  setMySkillState,
  updateAdminSkill,
  updateMySkill,
  type SkillDetail,
  type SkillRow,
} from '@/components/console/api';
import { formatDateTimeShort } from '@/components/console/format';
import { ArchiveSkillDialog } from '@/components/console/skills/ArchiveSkillDialog';
import { ReadinessChecklist } from '@/components/console/skills/ReadinessChecklist';
import { SkillFeedbackButtons } from '@/components/console/skills/SkillFeedbackButtons';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import {
  describeSkillFailure,
  reasonLabel,
  SKILL_SHARE_KEYS,
  SKILL_SOURCE_KEYS,
  SKILL_STATUS_KEYS,
  SKILL_TABS,
} from '@/components/console/skills/skills-copy';
import { SkillFilesPanel } from '@/components/console/skills/SkillFilesPanel';
import { SkillRevisionsPanel } from '@/components/console/skills/SkillRevisionsPanel';
import { SkillScopeForm, type SkillScopeValue } from '@/components/console/skills/SkillScopeForm';
import {
  applicableReasons,
  countChars,
  countUnits,
  formatUnits,
  frontmatterSummary,
  parseMarkdownBlocks,
  skillAppliesNow,
  type SkillTabId,
} from '@/components/console/skills/skills-view';
import { useI18n } from '@/i18n/LocaleProvider';

export interface SkillDrawerProps {
  open: boolean;
  skillId: string | null;
  scope: 'me' | 'admin';
  /** The section to show when it opens (the efficacy table asks for its own, spec E §8.2). */
  tab?: SkillTabId;
  /** `retrieveTopK`, repeated in the pinned hint. */
  topK: number;
  onClose: () => void;
  /** A write landed: the list behind the drawer reloads. */
  onChanged: () => void;
  onShare: (skill: SkillRow) => void;
  onDelete: (skill: SkillRow) => void;
  /** The drawer already holds the full detail, so it hands that over - not a list row. */
  onEdit: (skill: SkillDetail) => void;
}

function Fact({ label, value }: { label: string; value: ReactNode }): ReactNode {
  return (
    <div className="min-w-0">
      <dt className="label-caps">{label}</dt>
      <dd className="mt-0.5 truncate text-sm text-text">{value}</dd>
    </div>
  );
}

function OverviewTab({
  skill,
  canOffer,
  canReoffer,
  busy,
  onOffer,
  onReoffer,
}: {
  skill: SkillDetail;
  canOffer: boolean;
  canReoffer: boolean;
  busy: boolean;
  onOffer: () => void;
  onReoffer: () => void;
}): ReactNode {
  const { t } = useI18n();
  const reasons = applicableReasons(skill);
  const applies = skillAppliesNow(skill);
  return (
    <div className="space-y-3">
      <div
        className={
          'rounded-md border px-3 py-2 text-xs leading-5 ' +
          (applies
            ? 'border-brand/40 bg-[color:var(--brand-soft)] text-text'
            : 'border-border bg-surface-2 text-muted')
        }
      >
        <p className="font-medium text-text">
          {applies ? t('skill.overview.applies') : t('skill.overview.notApplies')}
        </p>
        {reasons.length > 0 ? (
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {reasons.map((code) => (
              <li key={code}>{reasonLabel(t, code)}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div>
        <p className="label-caps">{t('skill.overview.when')}</p>
        <p className="mt-0.5 text-xs leading-5 text-text">
          {skill.when.length > 0 ? skill.when : t('skill.overview.whenEmpty')}
        </p>
      </div>
      {skill.description.length > 0 ? (
        <p className="text-xs leading-5 text-muted">{skill.description}</p>
      ) : null}
      {skill.tags.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {skill.tags.map((tag) => (
            <Badge key={tag}>{tag}</Badge>
          ))}
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-3">
        <Fact label={t('skill.overview.status')} value={t(SKILL_STATUS_KEYS[skill.status])} />
        <Fact label={t('skill.overview.source')} value={t(SKILL_SOURCE_KEYS[skill.source])} />
        <Fact label={t('skill.overview.share')} value={t(SKILL_SHARE_KEYS[skill.shareState])} />
        <Fact label={t('skill.overview.version')} value={`v${skill.version}`} />
        <Fact
          label={t('skill.overview.updated')}
          value={formatDateTimeShort(new Date(skill.updatedAt).toISOString())}
        />
        <Fact label={t('skill.overview.license')} value={skill.license ?? t('skill.overview.licenseNone')} />
      </dl>
      {skill.sourceUrl !== null ? (
        <p className="mono truncate text-[11px] leading-4 text-muted">{skill.sourceUrl}</p>
      ) : null}

      {canOffer ? (
        <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
          <p className="text-xs leading-5 text-muted">{t('skill.offer.hint')}</p>
          <Button
            size="sm"
            variant="secondary"
            className="mt-1"
            disabled={busy}
            aria-label={t('skill.offer.aria', { name: skill.name })}
            onClick={onOffer}
          >
            {t('skill.offer.action')}
          </Button>
        </div>
      ) : null}

      {/* The reason an administrator wrote was stored in `skill_events` and never read back:
          the review queue promised "the member was told why" while the member saw nothing. */}
      {canReoffer ? (
        <div className="space-y-1 rounded-md border border-border bg-surface-2 px-3 py-2">
          <p className="label-caps">
            {t('skill.drawer.reviewNote', {
              when:
                skill.reviewedAt === null
                  ? '-'
                  : formatDateTimeShort(new Date(skill.reviewedAt).toISOString()),
            })}
          </p>
          <p className="text-xs leading-5 text-text">
            {skill.reviewNote !== null && skill.reviewNote.length > 0
              ? skill.reviewNote
              : t('skill.overview.whenEmpty')}
          </p>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            aria-label={t('skill.offer.aria', { name: skill.name })}
            onClick={onReoffer}
          >
            {t('skill.drawer.reoffer')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function ContentTab({ skill }: { skill: SkillDetail }): ReactNode {
  const { t } = useI18n();
  const blocks = parseMarkdownBlocks(skill.body);
  const entries = frontmatterSummary(skill.frontmatter);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] leading-4 text-muted">
          {t('skill.content.counters', {
            chars: countChars(skill.body),
            units: formatUnits(countUnits(skill.body)),
          })}
        </p>
        <CopyButton value={skill.body} label={t('skill.content.copy')} />
      </div>
      {blocks.length === 0 ? (
        <p className="text-xs text-muted">{t('skill.content.empty')}</p>
      ) : (
        <div className="space-y-1.5">
          {blocks.map((block, index) => {
            if (block.kind === 'code') {
              return (
                <pre
                  key={index}
                  className="mono overflow-x-auto rounded-md bg-surface-2 px-2 py-1.5 text-[11px] leading-5 text-text"
                >
                  {block.text}
                </pre>
              );
            }
            if (block.kind === 'heading') {
              return (
                <p key={index} className="text-sm font-semibold leading-6 text-text">
                  {block.text}
                </p>
              );
            }
            if (block.kind === 'list') {
              return (
                <ul key={index} className="list-disc space-y-0.5 pl-5 text-xs leading-5 text-text">
                  {block.items.map((item, itemIndex) => (
                    <li key={itemIndex}>{item}</li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={index} className="text-xs leading-5 text-text">
                {block.text}
              </p>
            );
          })}
        </div>
      )}
      {entries.length > 0 ? (
        <div className="rounded-md border border-border bg-surface-2 px-3 py-2">
          <p className="label-caps">{t('skill.content.frontmatter')}</p>
          <dl className="mt-1 grid gap-x-3 gap-y-0.5 sm:grid-cols-2">
            {entries.map((entry) => (
              <div key={entry.key} className="flex min-w-0 items-baseline gap-1.5">
                <dt className="mono shrink-0 text-[11px] text-muted">{entry.key}</dt>
                <dd className="truncate text-[11px] text-text">{entry.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The efficacy tab (spec E §8.3): what the platform measured, what a human said, whether the card
 * is worth delivering, and - when it is flagged - the button that dismisses the flag.
 *
 * The delivery numbers are the row's own counters; the per-window curve lives in the
 * administrator's efficacy tab, because it needs a window and this drawer shows one skill.
 */
function EfficacyTab({
  skill,
  busy,
  onVerdict,
  onClearFlag,
  onRecorded,
}: {
  skill: SkillDetail;
  busy: boolean;
  onVerdict: (verdict: SkillFeedbackVerdict) => Promise<SkillFeedbackOutcome>;
  onClearFlag: () => void;
  /** Reloads the drawer so the two counters and the flag banner show what the write produced. */
  onRecorded: () => void;
}): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      {skill.flagged ? (
        <div className="space-y-1.5 rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2">
          <p role="status" className="text-xs leading-5 text-text">
            {t('skill.feedback.flagBanner')}
          </p>
          <Button size="sm" variant="secondary" disabled={busy} onClick={onClearFlag}>
            {t('skill.feedback.clearFlag')}
          </Button>
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-3">
        <Fact label={t('skill.stats.served')} value={skill.servedCount} />
        <Fact label={t('skill.stats.fetched')} value={skill.fetchedCount} />
        <Fact label={t('skill.feedback.helped')} value={skill.feedback.helped} />
        <Fact label={t('skill.feedback.misleading')} value={skill.feedback.misleading} />
      </dl>

      <ReadinessChecklist report={skill.readiness} showWeakHint />

      <SkillFeedbackButtons
        skillName={skill.name}
        disabled={busy}
        onVerdict={onVerdict}
        onRecorded={onRecorded}
      />
    </div>
  );
}

function StatsTab({ skill }: { skill: SkillDetail }): ReactNode {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3">
        <Fact label={t('skill.stats.served')} value={skill.servedCount} />
        <Fact label={t('skill.stats.fetched')} value={skill.fetchedCount} />
        <Fact label={t('skill.stats.fullUnits')} value={formatUnits(skill.units.full)} />
        <Fact label={t('skill.stats.compactUnits')} value={formatUnits(skill.units.compact)} />
        <Fact label={t('skill.stats.files')} value={skill.files} />
        <Fact label={t('skill.stats.bytes')} value={formatUnits(skill.bytes)} />
      </dl>
      <p className="text-[11px] leading-4 text-muted">{t('skill.stats.note')}</p>
    </div>
  );
}

/**
 * The right-hand drawer: overview, content, files, versions, scope and stats, with a sticky
 * action bar.
 *
 * Every write is confirmed by reloading the detail (the server is the truth about versions
 * and applicability), and every failure lands inside the drawer as a sentence rather than
 * behind the overlay as a toast.
 */
export function SkillDrawer({
  open,
  skillId,
  scope,
  topK,
  onClose,
  onChanged,
  onShare,
  onDelete,
  onEdit,
  tab: requestedTab = 'overview',
}: SkillDrawerProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [tab, setTab] = useState<SkillTabId>(requestedTab);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [scopeDraft, setScopeDraft] = useState<SkillScopeValue | null>(null);
  const [nonce, setNonce] = useState(0);
  // Archiving asks for a reason (spec E §8.3), and the platform's own numbers are its first draft.
  const [archiving, setArchiving] = useState(false);

  const detail = useSkillQuery<SkillDetail | null>(
    (signal) => {
      if (!open || skillId === null) return Promise.resolve(null);
      return scope === 'admin' ? getAdminSkill(skillId, signal) : getMySkill(skillId, signal);
    },
    [skillId ?? '', scope, nonce, open],
  );

  // A request that arrives while the drawer is open still has to move it: the section lives in
  // this component's state, so the prop alone would be ignored after the first mount.
  useEffect(() => {
    setTab(requestedTab);
  }, [requestedTab, skillId]);

  // Closing the drawer must not leave the archive dialog armed for the next skill.
  useEffect(() => {
    if (!open) setArchiving(false);
  }, [open]);

  const skill = detail.data;
  useEffect(() => {
    if (skill === null) {
      setScopeDraft(null);
      return;
    }
    setScopeDraft({
      models: skill.models,
      tiers: skill.tiers,
      pinned: skill.pinned,
      enabled: skill.enabled,
    });
  }, [skill]);

  async function run(action: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    try {
      await action();
      setNonce((value) => value + 1);
      onChanged();
      toast.push({ title: done, tone: 'success' });
      return true;
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function stateAction(next: 'draft' | 'published' | 'archived'): void {
    if (skill === null) return;
    void run(
      () =>
        scope === 'admin'
          ? setAdminSkillState(skill.id, next)
          : setMySkillState(skill.id, next),
      t('skill.toast.stateChanged'),
    );
  }

  const scopeDirty =
    skill !== null &&
    scopeDraft !== null &&
    ((scopeDraft.models ?? []).join(',') !== (skill.models ?? []).join(',') ||
      (scopeDraft.tiers ?? []).slice().sort().join(',') !== (skill.tiers ?? []).slice().sort().join(',') ||
      scopeDraft.pinned !== skill.pinned ||
      scopeDraft.enabled !== skill.enabled);

  const body = ((): ReactNode => {
    if (detail.loading) return <LoadingBlock />;
    if (detail.error !== null) {
      return (
        <ErrorState
          message={describeSkillFailure(t, detail.error)}
          action={
            <Button size="sm" variant="secondary" onClick={detail.refresh}>
              {t('skill.page.retry')}
            </Button>
          }
        />
      );
    }
    if (skill === null) return null;
    if (tab === 'overview') {
      return (
        <OverviewTab
          skill={skill}
          busy={busy}
          canOffer={scope === 'me' && skill.status === 'published' && skill.shareState === 'none'}
          onOffer={() => {
            void run(() => offerMySkill(skill.id), t('skill.toast.offered'));
          }}
          canReoffer={scope === 'me' && skill.status === 'published' && skill.shareState === 'rejected'}
          onReoffer={() => {
            void run(() => offerMySkill(skill.id), t('skill.toast.offered'));
          }}
        />
      );
    }
    if (tab === 'content') return <ContentTab skill={skill} />;
    if (tab === 'files') {
      return (
        <SkillFilesPanel
          files={skill.filesIndex}
          busy={busy}
          onWrite={(path, content) =>
            run(
              () =>
                scope === 'admin'
                  ? putAdminSkillFile(skill.id, path, content)
                  : putMySkillFile(skill.id, path, content),
              t('skill.toast.fileSaved'),
            )
          }
          onDelete={(path) =>
            run(
              () =>
                scope === 'admin'
                  ? deleteAdminSkillFile(skill.id, path)
                  : deleteMySkillFile(skill.id, path),
              t('skill.toast.fileDeleted'),
            )
          }
        />
      );
    }
    if (tab === 'versions') {
      return (
        <SkillRevisionsPanel
          revisions={skill.revisions}
          current={skill.version}
          busy={busy}
          onRestore={(revision) =>
            run(
              () =>
                scope === 'admin'
                  ? restoreAdminSkillRevision(skill.id, revision)
                  : restoreMySkillRevision(skill.id, revision),
              t('skill.toast.restored'),
            )
          }
        />
      );
    }
    if (tab === 'efficacy') {
      return (
        <EfficacyTab
          skill={skill}
          busy={busy}
          onVerdict={(verdict) =>
            scope === 'admin' ? rateAdminSkill(skill.id, verdict) : rateMySkill(skill.id, verdict)
          }
          onRecorded={() => {
            // The counters and the flag live on the server: reload instead of guessing the
            // increment, and tell the list behind the drawer that a row changed.
            detail.refresh();
            onChanged();
          }}
          onClearFlag={() => {
            void run(
              () =>
                scope === 'admin' ? clearAdminSkillFlag(skill.id) : clearMySkillFlag(skill.id),
              t('skill.feedback.cleared'),
            );
          }}
        />
      );
    }
    if (tab === 'scope') {
      return (
        <div className="space-y-3">
          {scopeDraft === null ? null : (
            <>
              <SkillScopeForm
                value={scopeDraft}
                skillName={skill.name}
                topK={topK}
                disabled={busy}
                onChange={(patch) => {
                  setScopeDraft({ ...scopeDraft, ...patch });
                }}
              />
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="primary"
                  loading={busy}
                  disabled={!scopeDirty}
                  onClick={() => {
                    void run(
                      () =>
                        scope === 'admin'
                          ? updateAdminSkill(skill.id, scopeDraft)
                          : updateMySkill(skill.id, scopeDraft),
                      t('skill.toast.saved'),
                    );
                  }}
                >
                  {t('skill.action.save')}
                </Button>
              </div>
            </>
          )}
        </div>
      );
    }
    return <StatsTab skill={skill} />;
  })();

  return (
    <Drawer
      open={open}
      onClose={onClose}
      busy={busy}
      title={skill !== null && skill.name.length > 0 ? skill.name : t('skill.drawer.title')}
      description={
        skill === null ? undefined : (
          <span className="mono">
            {skill.slug} · v{skill.version}
          </span>
        )
      }
      footer={
        skill === null ? null : (
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button size="sm" variant="secondary" onClick={() => onEdit(skill)} disabled={busy}>
                {t('skill.action.edit')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || skill.status === 'published'}
                onClick={() => {
                  stateAction('published');
                }}
              >
                <CheckCircle2 size={13} aria-hidden="true" />
                {t('skill.action.publish')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || skill.status === 'archived'}
                onClick={() => {
                  setArchiving(true);
                }}
              >
                <Archive size={13} aria-hidden="true" />
                {t('skill.action.archive')}
              </Button>
            </div>
            <div className="flex items-center gap-1.5">
              {busy ? <Spinner size={14} /> : null}
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || skill.status !== 'published'}
                onClick={() => onShare(skill)}
              >
                <Link2 size={13} aria-hidden="true" />
                {t('skill.action.share')}
              </Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => onDelete(skill)}>
                <Trash2 size={13} aria-hidden="true" />
                {t('skill.action.delete')}
              </Button>
            </div>
          </div>
        )
      }
    >
      <div className="space-y-3">
        <Tabs
          size="sm"
          label={t('skill.tab.label')}
          value={tab}
          onChange={setTab}
          items={SKILL_TABS.map((entry) => ({ value: entry.value, label: t(entry.labelKey) }))}
        />
        {problem !== null ? (
          <p role="alert" className="text-xs leading-5 text-danger">
            {problem}
          </p>
        ) : null}
        <div role="tabpanel" data-tab={tab}>
          {body}
        </div>
      </div>
      {/* Retiring asks for a reason, and starts from the platform's own numbers: the operator
         edits prose, the platform never writes the sentence (spec E §8.3). It is a sibling of
         the panel body on purpose - `useDialogBehavior` stacks panels, so Escape and Tab stay in
         the dialog while the drawer underneath keeps its own state. */}
      <ArchiveSkillDialog
        target={archiving && skill !== null ? { id: skill.id, name: skill.name, slug: skill.slug } : null}
        summary={t('skill.archive.summary', {
          served: skill?.servedCount ?? 0,
          fetched: skill?.fetchedCount ?? 0,
          helped: skill?.feedback.helped ?? 0,
          misleading: skill?.feedback.misleading ?? 0,
        })}
        onCancel={() => {
          setArchiving(false);
        }}
        onConfirm={async (id, note) => {
          const retired = await run(
            () =>
              scope === 'admin'
                ? setAdminSkillState(id, 'archived', note)
                : setMySkillState(id, 'archived', note),
            t('skill.toast.stateChanged'),
          );
          if (retired) setArchiving(false);
        }}
      />
    </Drawer>
  );
}
