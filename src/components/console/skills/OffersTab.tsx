'use client';

import { useState, type ReactNode } from 'react';
import { Check, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { ErrorState } from '@/components/ui/EmptyState';
import { Field, Textarea } from '@/components/ui/Input';
import { LoadingBlock } from '@/components/ui/Spinner';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import {
  isAbortError,
  listSkillOffers,
  resolveSkillOffer,
  type SkillOfferView,
} from '@/components/console/api';
import { formatDateTimeShort } from '@/components/console/format';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { describeSkillFailure } from '@/components/console/skills/skills-copy';
import { useI18n } from '@/i18n/LocaleProvider';

const QUEUE_STATUSES = ['offered', 'adopted', 'rejected'] as const;
type QueueStatus = (typeof QUEUE_STATUSES)[number];

const REASON_MAX = 200;

interface DecisionProps {
  offer: SkillOfferView;
  status: QueueStatus;
  onResolved: () => void;
}

function Decision({ offer, status, onResolved }: DecisionProps): ReactNode {
  const { t } = useI18n();
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (status !== 'offered') {
    return (
      <p className="text-xs leading-5 text-muted">
        {status === 'adopted' ? t('skill.admin.offers.alreadyAdopted') : t('skill.admin.offers.alreadyRejected')}
      </p>
    );
  }

  async function resolve(action: 'adopt' | 'reject'): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await resolveSkillOffer(offer.id, action, reason);
      toast.push({
        title: action === 'adopt' ? t('skill.toast.adopted') : t('skill.toast.rejected'),
        tone: 'success',
      });
      setReason('');
      onResolved();
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-border bg-surface-2 px-3 py-2">
      <Field
        label={t('skill.admin.offers.reason')}
        hint={t('skill.admin.offers.reasonHint')}
        required
      >
        <Textarea
          rows={2}
          value={reason}
          maxLength={REASON_MAX}
          disabled={busy}
          aria-label={t('skill.admin.offers.reasonAria', { name: offer.name })}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          onClick={() => {
            void resolve('adopt');
          }}
        >
          <Check size={13} aria-hidden="true" />
          {t('skill.admin.offers.adopt')}
        </Button>
        <Button
          size="sm"
          variant="danger"
          loading={busy}
          disabled={reason.trim().length === 0}
          onClick={() => {
            void resolve('reject');
          }}
        >
          <X size={13} aria-hidden="true" />
          {t('skill.admin.offers.reject')}
        </Button>
        <p className="text-[11px] leading-4 text-muted">{t('skill.admin.offers.copyNote')}</p>
      </div>
      {problem !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The review queue: what members asked to share, side by side with the copy an adoption
 * would create.
 *
 * Adopting is a *copy* (spec SK 5.11), so the right pane says what the platform row would be
 * made of - and that later edits by the owner will not reach it. Rejecting needs a reason
 * because the member reads it on their own row.
 */
export function OffersTab(): ReactNode {
  const { t } = useI18n();
  const [status, setStatus] = useState<QueueStatus>('offered');
  const [nonce, setNonce] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);

  const queue = useSkillQuery(
    (signal) => listSkillOffers(status, signal),
    [status, nonce],
  );
  const offers = queue.data ?? [];
  const active = offers.find((offer) => offer.id === activeId) ?? offers[0] ?? null;

  return (
    <div className="space-y-3">
      <Tabs
        size="sm"
        label={t('skill.admin.offers.statusAria')}
        value={status}
        onChange={(value) => {
          setStatus(value);
          setActiveId(null);
        }}
        items={QUEUE_STATUSES.map((value) => ({
          value,
          label: t(value === 'offered'
            ? 'skill.admin.offers.queueOffered'
            : value === 'adopted' ? 'skill.admin.offers.queueAdopted' : 'skill.admin.offers.queueRejected'),
        }))}
      />

      {queue.loading ? (
        <div role="status">
          <LoadingBlock label={t('skill.workbench.loading')} />
        </div>
      ) : null}

      {!queue.loading && queue.error !== null ? (
        <ErrorState
          message={describeSkillFailure(t, queue.error)}
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setNonce((value) => value + 1);
              }}
            >
              {t('skill.page.retry')}
            </Button>
          }
        />
      ) : null}

      {queue.data !== null && offers.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-4 py-10 text-center text-xs text-muted">
          {t('skill.admin.offers.empty')}
        </p>
      ) : null}

      {offers.length > 0 ? (
        <div className="grid gap-3 lg:grid-cols-[17rem_1fr]">
          <ul className="divide-y divide-border rounded-md border border-border">
            {offers.map((offer) => (
              <li key={offer.id}>
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(offer.id);
                  }}
                  aria-pressed={active?.id === offer.id}
                  className={
                    'block w-full px-3 py-2 text-left transition-colors hover:bg-surface-2 ' +
                    (active?.id === offer.id ? 'bg-surface-2' : 'bg-surface')
                  }
                >
                  <span className="block truncate text-sm font-medium text-text">{offer.name}</span>
                  <span className="mono block truncate text-[11px] text-muted">{offer.slug}</span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <Badge mono>v{offer.version}</Badge>
                    <span className="text-[11px] text-muted">
                      {formatDateTimeShort(new Date(offer.updatedAt).toISOString())}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>

          {active === null ? null : (
            <div className="space-y-2">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-md border border-border bg-surface px-3 py-2">
                  <p className="label-caps">{t('skill.admin.offers.memberSide')}</p>
                  <p className="mt-1 text-sm font-medium text-text">{active.name}</p>
                  <p className="mono text-[11px] text-muted">{active.slug}</p>
                  <p className="mt-1 text-xs leading-5 text-muted">{active.description}</p>
                  <p className="mt-1 text-xs leading-5 text-text">{active.when}</p>
                  <pre className="mono mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-[11px] leading-4 text-muted">
                    {active.bodyPreview}
                  </pre>
                  <p className="mt-1 text-[11px] text-muted">
                    {t('skill.admin.offers.owner', { owner: active.ownerName ?? t('skill.admin.offers.ownerUnknown') })}
                  </p>
                </div>
                <div className="rounded-md border border-border bg-surface px-3 py-2">
                  <p className="label-caps">{t('skill.admin.offers.platformSide')}</p>
                  <p className="mt-1 text-xs leading-5 text-muted">{t('skill.admin.offers.platformBody')}</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-4 text-muted">
                    <li>{t('skill.admin.offers.platformItemName')}</li>
                    <li>{t('skill.admin.offers.platformItemSource')}</li>
                    <li>{t('skill.admin.offers.platformItemFiles')}</li>
                  </ul>
                </div>
              </div>
              <Decision
                key={active.id}
                offer={active}
                status={status}
                onResolved={() => {
                  setNonce((value) => value + 1);
                }}
              />
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
