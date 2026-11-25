'use client';

import { useState, type ReactNode } from 'react';
import { Link2 } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { CopyButton } from '@/components/ui/CopyButton';
import { Field, Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import {
  isAbortError,
  listAdminSkillShares,
  listMySkillShares,
  mintAdminSkillShare,
  mintMySkillShare,
  revokeAdminSkillShare,
  revokeMySkillShare,
  type SkillShareView,
} from '@/components/console/api';
import { formatDateTimeShort } from '@/components/console/format';
import { formatRelativeIn } from '@/components/console/time-copy';
import { useSkillQuery } from '@/components/console/skills/use-skill-query';
import { useNow } from '@/components/console/use-now';
import { useToast } from '@/components/ui/Toast';
import { describeSkillFailure } from '@/components/console/skills/skills-copy';
import { useI18n } from '@/i18n/LocaleProvider';

const MAX_DAYS = 30;
const MAX_USES = 1000;

export interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  /** Which surface minted the link; the token is the same either way. */
  scope: 'me' | 'admin';
  skill: { id: string; name: string; slug: string } | null;
}

/**
 * Mint, read and revoke share links.
 *
 * The plaintext token exists for exactly one response: the server keeps only its hash and a
 * hint, so the dialog shows it once, with a copy button and a select-it-yourself fallback
 * (clipboard access is denied on plain LAN addresses), and never again.
 */
export function ShareDialog({ open, onClose, scope, skill }: ShareDialogProps): ReactNode {
  const { t } = useI18n();
  const now = useNow();
  const toast = useToast();
  const [days, setDays] = useState('7');
  const [maxUses, setMaxUses] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  const shares = useSkillQuery<SkillShareView[]>(
    (signal) => {
      if (!open || skill === null) return Promise.resolve([]);
      return scope === 'admin' ? listAdminSkillShares(skill.id, signal) : listMySkillShares(skill.id, signal);
    },
    [skill?.id ?? '', scope, nonce, open],
  );

  function close(): void {
    setToken(null);
    setProblem(null);
    setMaxUses('');
    onClose();
  }

  async function mint(): Promise<void> {
    if (skill === null) return;
    const parsedDays = Math.min(Math.max(Number(days) || 0, 1), MAX_DAYS);
    const parsedUses = maxUses.trim().length === 0 ? null : Math.min(Math.max(Number(maxUses) || 0, 1), MAX_USES);
    setBusy(true);
    setProblem(null);
    try {
      const minted =
        scope === 'admin'
          ? await mintAdminSkillShare(skill.id, { expiresInDays: parsedDays, maxUses: parsedUses })
          : await mintMySkillShare(skill.id, { expiresInDays: parsedDays, maxUses: parsedUses });
      setToken(minted.token);
      setNonce((value) => value + 1);
      toast.push({ title: t('skill.shareDialog.minted'), tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(shareId: string): Promise<void> {
    if (skill === null) return;
    setBusy(true);
    setProblem(null);
    try {
      if (scope === 'admin') await revokeAdminSkillShare(skill.id, shareId);
      else await revokeMySkillShare(skill.id, shareId);
      setNonce((value) => value + 1);
      toast.push({ title: t('skill.shareDialog.revoked'), tone: 'success' });
    } catch (error) {
      if (!isAbortError(error)) setProblem(describeSkillFailure(t, error));
    } finally {
      setBusy(false);
    }
  }

  const rows = shares.data ?? [];
  const body = skill === null ? null : (
    <div className="space-y-4">
      <p className="rounded-md border border-warning/40 bg-[color:var(--warning-soft)] px-3 py-2 text-xs leading-5 text-text">
        {t('skill.shareDialog.warning')}
      </p>

      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={t('skill.shareDialog.days')} hint={t('skill.shareDialog.daysHint')}>
          <Input
            type="number"
            min={1}
            max={MAX_DAYS}
            value={days}
            disabled={busy}
            onChange={(event) => {
              setDays(event.target.value);
            }}
          />
        </Field>
        <Field label={t('skill.shareDialog.uses')} hint={t('skill.shareDialog.usesHint')}>
          <Input
            type="number"
            min={1}
            max={MAX_USES}
            value={maxUses}
            disabled={busy}
            onChange={(event) => {
              setMaxUses(event.target.value);
            }}
          />
        </Field>
      </div>
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] leading-4 text-muted">{t('skill.shareDialog.attachmentsExcluded')}</p>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          onClick={() => {
            void mint();
          }}
        >
          {t('skill.shareDialog.mint')}
        </Button>
      </div>

      {token !== null ? (
        <div className="space-y-1.5 rounded-md border border-brand/40 bg-[color:var(--brand-soft)] px-3 py-2">
          <p className="text-xs font-medium text-text">{t('skill.shareDialog.tokenTitle')}</p>
          <div className="flex items-center gap-1.5">
            <Input
              readOnly
              mono
              value={token}
              aria-label={t('skill.shareDialog.tokenAria')}
              onFocus={(event) => {
                event.target.select();
              }}
            />
            <CopyButton value={token} label={t('skill.shareDialog.copy')} />
          </div>
          <p className="text-[11px] leading-4 text-muted">{t('skill.shareDialog.tokenOnce')}</p>
        </div>
      ) : null}

      {/* A failed read must not render as "no links yet": that reads as a fact, not an error. */}
      {shares.error !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {describeSkillFailure(t, shares.error)}
        </p>
      ) : null}
      {shares.error === null && rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-xs text-muted">
          {t('skill.shareDialog.empty')}
        </p>
      ) : null}
      {rows.length === 0 ? null : (
        <ul className="divide-y divide-border rounded-md border border-border">
          {rows.map((share) => (
            <li key={share.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="mono truncate text-xs text-text">{share.hint}</p>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                  <span>{formatDateTimeShort(new Date(share.expiresAt).toISOString())}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {share.maxUses === null
                      ? t('skill.shareDialog.usesUnlimited', { used: share.uses })
                      : t('skill.shareDialog.usesUsed', { used: share.uses, max: share.maxUses })}
                  </span>
                  {share.revokedAt !== null ? (
                    <Badge tone="danger">{t('skill.shareDialog.revokedBadge')}</Badge>
                  ) : (
                    <span>{formatRelativeIn(t, new Date(share.createdAt).toISOString(), now)}</span>
                  )}
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || share.revokedAt !== null}
                onClick={() => {
                  void revoke(share.id);
                }}
              >
                {t('skill.shareDialog.revoke')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {problem !== null ? (
        <p role="alert" className="text-xs leading-5 text-danger">
          {problem}
        </p>
      ) : null}
    </div>
  );

  return (
    <Modal
      open={open}
      onClose={close}
      size="lg"
      title={t('skill.shareDialog.title', { name: skill?.name ?? '' })}
      description={
        <span className="flex items-center gap-1.5">
          <Link2 size={12} aria-hidden="true" />
          {t('skill.shareDialog.description')}
        </span>
      }
      footer={
        <Button variant="secondary" size="sm" onClick={close}>
          {t('skill.action.close')}
        </Button>
      }
    >
      {body}
    </Modal>
  );
}
