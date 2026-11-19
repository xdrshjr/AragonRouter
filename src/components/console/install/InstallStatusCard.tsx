'use client';

import Link from 'next/link';
import { Check, Circle, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useI18n } from '@/i18n/LocaleProvider';
import type { MessageKey } from '@/i18n/types';
import type { SkillInstallModel } from './use-skill-install';
import type { InstallSummary } from '@/shared/skill-install/types';
import { SKILL_TARGETS } from '@/shared/api-docs/install-command';

export const INSTALL_STATUS_KEYS: Record<InstallSummary['status'], MessageKey> = {
  issued:'install.status.issued',claimed:'install.status.claimed',
  completed:'install.status.completed',
  expired:'install.status.expired',revoked:'install.status.revoked',
};
interface StatusProps { model: SkillInstallModel; onRevoke: (record: InstallSummary) => void }

export function InstallStatusCard({ model,onRevoke }: StatusProps) {
  const { t } = useI18n();
  const summary = model.summary;
  const completed = summary?.status === 'completed';
  const active = summary && ['issued','claimed'].includes(summary.status);
  const title = model.unknown ? 'install.status.unknown' : summary
    ? INSTALL_STATUS_KEYS[summary.status] : 'install.status.idle';
  return <aside className="min-w-0 rounded-xl border border-border bg-surface p-5">
    <h2 className="flex items-center gap-2 text-sm font-semibold">
      <ShieldCheck size={16} className="text-brand" aria-hidden="true" />
      {t('install.statusTitle')}</h2>
    <p aria-live="polite" className="mt-5 text-base font-medium">{t(title)}</p>
    {active && <p className="mono mt-2 text-xs text-muted">
      {t('install.remaining',{seconds:Math.ceil(model.remaining/1000)})}</p>}
    <ol className="my-6 space-y-4 text-xs">
      {(['issued','claimed','completed'] as const).map((step,index) => {
        const rank = summary ? ['issued','claimed','completed'].indexOf(summary.status) : -1;
        return <li key={step} className="flex items-center gap-3">
          {rank >= index ? <Check size={15} className="text-brand" aria-hidden="true" />
            : <Circle size={13} className="text-muted" aria-hidden="true" />}
          <span className={rank >= index ? 'text-text' : 'text-muted'}>
            {t(INSTALL_STATUS_KEYS[step])}</span></li>;
      })}
    </ol>
    {summary?.key && <code className="mono block break-all text-xs text-brand">
      {summary.key.prefix}…</code>}
    {summary && <code className="mono mt-2 block break-all text-[11px] text-muted">
      {SKILL_TARGETS[summary.target]}</code>}
    {summary?.confirmedAt && <time className="mt-2 block break-all text-xs text-muted"
      dateTime={summary.confirmedAt}>{summary.confirmedAt}</time>}
    <div className="mt-5 flex flex-wrap gap-2">
      {(summary || model.unknown) && <Button size="sm" onClick={model.recheck}>
        {t('install.recheck')}</Button>}
      {active && <Button size="sm" onClick={() => onRevoke(summary)}>{t('install.cancel')}</Button>}
      {completed && <Button size="sm" variant="danger" onClick={() => onRevoke(summary)}>
        {t('install.revoke')}</Button>}
      {summary && !active && <Button size="sm" onClick={model.reset}>
        {t(completed ? 'install.newProject':'install.regenerate')}</Button>}
    </div>
    <Link href="/console/docs" className="mt-4 inline-block text-xs text-brand hover:underline">
      {t('nav.docs.label')}</Link>
    <p className="mt-5 border-t border-border pt-4 text-xs leading-6 text-muted">
      {t('install.statusHint')}</p>
  </aside>;
}
