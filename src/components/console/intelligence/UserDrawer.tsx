'use client';

import { useState, type ReactNode } from 'react';
import {
  getAgentUser,
  purgeAgentUser,
  revealAgentUserContent,
  setAgentUserDisabled,
} from '@/components/console/api';
import { RevealDialog } from '@/components/console/intelligence/RevealDialog';
import { LEARNING_KEYS } from '@/components/console/intelligence/intelligence-copy';
import type {
  AdminContent,
  AdminUserDetail,
  AdminUserRow,
  LearningMode,
} from '@/components/console/intelligence/intelligence-types';
import {
  describeFailure,
  useIntelligenceToasts,
} from '@/components/console/intelligence/use-intelligence-toast';
import { formatNumber } from '@/components/console/format';
import { useAdminQuery } from '@/components/console/use-admin-query';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { ErrorState } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Input';
import { ConfirmDialog } from '@/components/ui/Modal';
import { LoadingBlock } from '@/components/ui/Spinner';
import { useI18n } from '@/i18n/LocaleProvider';

export interface UserDrawerProps {
  user: AdminUserRow | null;
  onClose: () => void;
  /** A pause, resume or purge changed the row: the list refetches. */
  onChanged: () => void;
}

/** Everything an administrator may know about one user, and the three things they may do. */
export function UserDrawer({ user, onClose, onChanged }: UserDrawerProps): ReactNode {
  const { t } = useI18n();
  return (
    <Drawer
      open={user !== null}
      onClose={onClose}
      title={user ? (user.displayName ?? user.username) : ''}
      description={user ? `@${user.username}` : undefined}
    >
      {user ? (
        <DrawerContent key={user.userId} user={user} onClose={onClose} onChanged={onChanged} />
      ) : (
        <LoadingBlock label={t('common.state.loading')} />
      )}
    </Drawer>
  );
}

function PrefRow({ label, value }: { label: string; value: string }): ReactNode {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border py-1.5 text-sm last:border-0">
      <dt className="text-muted">{label}</dt>
      <dd className="text-text">{value}</dd>
    </div>
  );
}

function DrawerContent({ user, onClose, onChanged }: Required<UserDrawerProps> & { user: AdminUserRow }): ReactNode {
  const { t } = useI18n();
  const query = useAdminQuery((signal) => getAgentUser(user.userId, signal), [user.userId]);
  if (query.loading) return <LoadingBlock label={t('common.state.loading')} />;
  if (!query.data) {
    return (
      <ErrorState
        title={t('intelligence.user.loadFailed')}
        message={query.error?.message ?? ''}
        action={
          <Button size="sm" variant="secondary" onClick={query.refresh}>
            {t('intelligence.page.retry')}
          </Button>
        }
      />
    );
  }
  const detail = query.data;
  return (
    <div className="space-y-6">
      <PauseSection
        detail={detail}
        onChanged={() => {
          query.refresh();
          onChanged();
        }}
      />
      <PrefsSection detail={detail} />
      <UsageSection detail={detail} />
      <ContentSection user={user} />
      <PurgeSection
        user={user}
        onPurged={() => {
          onChanged();
          onClose();
        }}
      />
    </div>
  );
}

function PauseSection({ detail, onChanged }: { detail: AdminUserDetail; onChanged: () => void }): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const [reason, setReason] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const paused = detail.disabledByAdmin;

  async function toggle(): Promise<void> {
    setIsBusy(true);
    try {
      await setAgentUserDisabled(detail.userId, !paused, paused ? undefined : reason);
      setReason('');
      onChanged();
    } catch (cause) {
      toasts.failure(cause, 'intelligence.user.updateFailed');
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      {paused ? (
        <p role="status" className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-sm text-warning">
          {detail.disabledReason
            ? t('intelligence.user.paused', { reason: detail.disabledReason })
            : t('intelligence.user.pausedNoReason')}
        </p>
      ) : (
        <Input
          aria-label={t('intelligence.user.pauseReason')}
          placeholder={t('intelligence.user.pauseReason')}
          maxLength={200}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      )}
      <Button
        size="sm"
        variant={paused ? 'primary' : 'secondary'}
        loading={isBusy}
        loadingLabel={t('common.state.working')}
        onClick={() => {
          void toggle();
        }}
      >
        {paused ? t('intelligence.user.resume') : t('intelligence.user.pause')}
      </Button>
    </section>
  );
}

function PrefsSection({ detail }: { detail: AdminUserDetail }): ReactNode {
  const { t } = useI18n();
  const yesNo = (value: boolean): string => (value ? t('intelligence.user.yes') : t('intelligence.user.no'));
  const mode = (value: LearningMode | null): string =>
    value ? t(LEARNING_KEYS[value]) : t('intelligence.user.inherit');
  const p = detail.prefs;
  return (
    <section>
      <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{t('intelligence.user.prefs')}</h3>
      <dl>
        <PrefRow label={t('intelligence.user.prefEnabled')} value={yesNo(p.enabled)} />
        <PrefRow label={t('intelligence.user.prefReflection')} value={yesNo(p.reflection)} />
        <PrefRow label={t('intelligence.user.prefGeneUse')} value={yesNo(p.geneUse)} />
        <PrefRow label={t('intelligence.user.prefMemoryUse')} value={yesNo(p.memoryUse)} />
        <PrefRow label={t('intelligence.user.prefGeneLearning')} value={mode(p.geneLearning)} />
        <PrefRow label={t('intelligence.user.prefMemoryLearning')} value={mode(p.memoryLearning)} />
        <PrefRow label={t('intelligence.user.prefCommands')} value={yesNo(p.explicitCommands)} />
        <PrefRow label={t('intelligence.user.prefOnboarded')} value={yesNo(p.onboarded)} />
      </dl>
    </section>
  );
}

function UsageSection({ detail }: { detail: AdminUserDetail }): ReactNode {
  const { t } = useI18n();
  return (
    <section>
      <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-muted">{t('intelligence.user.usage')}</h3>
      <p className="mb-2 text-xs text-muted">
        {t('intelligence.user.advice')}:{' '}
        {t('intelligence.user.adviceValue', {
          helpful: detail.advice.helpful,
          noise: detail.advice.noise,
          unrated: detail.advice.unrated,
        })}
      </p>
      {detail.usage.length === 0 ? (
        <p className="text-sm text-muted">{t('intelligence.user.usageEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted">
              <tr>
                <th className="py-1 pr-3 font-medium">{t('intelligence.user.usageDay')}</th>
                <th className="py-1 pr-3 font-medium">{t('intelligence.user.usageKind')}</th>
                <th className="py-1 pr-3 text-right font-medium">{t('intelligence.user.usageCalls')}</th>
                <th className="py-1 text-right font-medium">{t('intelligence.user.usageTokens')}</th>
              </tr>
            </thead>
            <tbody>
              {detail.usage.map((row) => (
                <tr key={`${row.day}:${row.kind}`} className="border-t border-border">
                  <td className="tabular py-1 pr-3">{row.day}</td>
                  <td className="py-1 pr-3">
                    {row.kind === 'fast' ? t('intelligence.user.usageFast') : t('intelligence.user.usageLearn')}
                  </td>
                  <td className="tabular py-1 pr-3 text-right">{formatNumber(row.calls)}</td>
                  <td className="tabular py-1 text-right">
                    {formatNumber(row.inputTokens + row.outputTokens)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ContentSection({ user }: { user: AdminUserRow }): ReactNode {
  const { t } = useI18n();
  const [dialog, setDialog] = useState(false);
  const [content, setContent] = useState<AdminContent | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reveal(): Promise<void> {
    setIsBusy(true);
    setError(null);
    try {
      const genes = await revealAgentUserContent(user.userId, 'genes');
      const memories = await revealAgentUserContent(user.userId, 'memories');
      setContent({ genes: genes.genes, memories: memories.memories });
      setDialog(false);
    } catch (cause) {
      const detail = describeFailure(t, cause);
      setError(detail.length > 0 ? detail : t('intelligence.user.revealFailed'));
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <Button
        size="sm"
        variant="secondary"
        onClick={() => {
          setDialog(true);
        }}
      >
        {t('intelligence.user.reveal')}
      </Button>
      <RevealDialog
        open={dialog}
        busy={isBusy}
        error={error}
        onConfirm={() => {
          void reveal();
        }}
        onCancel={() => {
          setDialog(false);
          setError(null);
        }}
      />
      {content ? <RevealedContent content={content} /> : null}
    </section>
  );
}

function RevealedContent({ content }: { content: AdminContent }): ReactNode {
  const { t } = useI18n();
  if (content.genes.length === 0 && content.memories.length === 0) {
    return <p className="text-sm text-muted">{t('intelligence.user.revealEmpty')}</p>;
  }
  return (
    <div className="space-y-4">
      <ContentList title={t('intelligence.user.revealGenes', { count: content.genes.length })}
        items={content.genes.map((gene) => ({ id: gene.id, name: gene.name, body: gene.body }))} />
      <ContentList title={t('intelligence.user.revealMemories', { count: content.memories.length })}
        items={content.memories.map((memory) => ({ id: memory.id, name: memory.title, body: memory.body }))} />
    </div>
  );
}

function ContentList({ title, items }: { title: string; items: { id: string; name: string; body: string }[] }): ReactNode {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-medium text-text">{title}</h4>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-md border border-border bg-surface-2 p-2.5">
            <p className="text-sm font-medium text-text">{item.name}</p>
            <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-muted">
              {item.body}
            </pre>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PurgeSection({ user, onPurged }: { user: AdminUserRow; onPurged: () => void }): ReactNode {
  const { t } = useI18n();
  const toasts = useIntelligenceToasts();
  const [open, setOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  async function purge(): Promise<void> {
    setIsBusy(true);
    try {
      await purgeAgentUser(user.userId);
      toasts.success('intelligence.user.purgeDone');
      setOpen(false);
      onPurged();
    } catch (cause) {
      toasts.failure(cause, 'intelligence.user.purgeFailed');
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <section>
      <Button
        size="sm"
        variant="danger"
        onClick={() => {
          setOpen(true);
        }}
      >
        {t('intelligence.user.purge')}
      </Button>
      <ConfirmDialog
        open={open}
        destructive
        busy={isBusy}
        title={t('intelligence.user.purgeTitle')}
        description={t('intelligence.user.purgeDescription', { user: user.username })}
        confirmLabel={t('intelligence.user.purgeConfirm')}
        requireText={user.username}
        onConfirm={() => {
          void purge();
        }}
        onCancel={() => {
          setOpen(false);
        }}
      />
    </section>
  );
}
