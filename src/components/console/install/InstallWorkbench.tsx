'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';
import { CopyButton } from '@/components/ui/CopyButton';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useDocOrigin } from '@/components/console/docs/use-doc-origin';
import { useSkillInstall, type SkillInstallModel } from './use-skill-install';
import { InstallCommandCard } from './InstallCommandCard';
import { InstallStatusCard } from './InstallStatusCard';
import { InstallHistory } from './InstallHistory';
import { isPendingInstallation } from '@/shared/skill-install/state';
import { INSTALL_TARGETS, type InstallSummary } from '@/shared/skill-install/types';
import type { AgentTarget, InstallShell } from '@/shared/api-docs/types';

const FIELD = 'w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text '
  + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand';
interface PendingChange { target?: AgentTarget; name?: string }

function useInstallForm(model: SkillInstallModel) {
  const [target,setTarget] = useState<AgentTarget>('codex');
  const [name,setName] = useState('');
  const [shell,setShell] = useState<InstallShell>('posix');
  const [replace,setReplace] = useState(false);
  const [pending,setPending] = useState<PendingChange | null>(null);
  const [revoking,setRevoking] = useState<InstallSummary | null>(null);
  useEffect(() => { if (/Win/i.test(navigator.platform)) setShell('powershell'); }, []);
  useEffect(() => { setPending(null); setRevoking(null); }, [model.owner]);
  function apply(change: PendingChange) {
    if (change.target) setTarget(change.target);
    if (change.name !== undefined) setName(change.name);
  }
  function change(value: PendingChange) {
    if (isPendingInstallation(model.summary)) { setPending(value); return; }
    apply(value);
  }
  async function confirm() {
    const record = revoking ?? model.summary;
    if (!record || !await model.revoke(record.id)) return;
    if (pending) { apply(pending); model.reset(); }
    setPending(null); setRevoking(null);
  }
  return {target,name,shell,setShell,replace,setReplace,pending,revoking,setRevoking,change,confirm,
    cancel:() => {setPending(null); setRevoking(null);}};
}
type InstallForm = ReturnType<typeof useInstallForm>;

function InstallFields({ form,origin,busy,validName }: {
  form: InstallForm; origin: string | null; busy: boolean; validName: boolean;
}) {
  const { t } = useI18n();
  return <div className="space-y-5">
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="space-y-2 text-xs text-muted"><span>{t('docs.agentTarget')}</span>
        <select className={FIELD} value={form.target} disabled={busy}
          onChange={(event) => form.change({target:event.target.value as AgentTarget})}>
          {INSTALL_TARGETS.map((target) => <option key={target} value={target}>
            {{codex:'Codex',claude:'Claude Code',cursor:'Cursor',generic:'Generic'}[target]}
          </option>)}
        </select></label>
      <label className="space-y-2 text-xs text-muted"><span>{t('docs.installShell')}</span>
        <select className={FIELD} value={form.shell}
          onChange={(event) => form.setShell(event.target.value as InstallShell)}>
          <option value="posix">POSIX</option><option value="powershell">PowerShell</option>
        </select></label>
    </div>
    <label className="block space-y-2 text-xs text-muted"><span>{t('install.address')}</span>
      <input className={FIELD+' mono'} readOnly value={origin ?? ''}
        placeholder={t('docs.originPending')} onFocus={(event) => event.target.select()} />
      <span className="block leading-5">{t('install.addressHint')}</span></label>
    {origin && <CopyButton value={origin} ariaLabel={t('install.address')} />}
    <label className="block space-y-2 text-xs text-muted"><span>{t('install.name')}</span>
      <input className={FIELD} value={form.name} disabled={busy} autoComplete="off"
        aria-invalid={!validName || undefined}
        aria-describedby={validName ? 'install-name-hint' : 'install-name-hint install-form-error'}
        placeholder={t('install.namePlaceholder',
          {target:form.target})}
        onChange={(event) => form.change({name:event.target.value})} />
      <span id="install-name-hint" className="block leading-5">{t('install.nameHint')}</span>
    </label>
    <label className="flex items-start gap-3 rounded-lg border border-border p-3 text-xs">
      <input type="checkbox" checked={form.replace}
        className="mt-0.5 accent-brand focus-visible:outline-brand"
        onChange={(event) => form.setReplace(event.target.checked)} />
      <span>{t('install.replace')}<span className="mt-1 block leading-5 text-muted">
        {t('install.replaceHint')}</span></span></label>
  </div>;
}

function InstallHelp() {
  const { t,locale } = useI18n();
  return <div className="mt-4 space-y-4 rounded-xl border border-border p-5 text-xs leading-6">
    <p className="text-muted">{t('install.scope')}</p>
    <p className="text-muted">{t('install.requirements')}</p>
    <p className="text-muted">{t('install.permissions')}</p>
    <p className="text-muted">{t('install.agentLinkLead')}{' '}
      <a href="/console/agent" className="text-brand hover:underline">
        {t('install.agentLinkText')}</a></p>
    <div className="flex flex-wrap gap-3 text-brand">
      <a href={`/api/docs/skill?lang=${locale}&download=1`} className="hover:underline">
        {t('docs.downloadSkill')}</a>
      <a href={`/api/docs/reference?lang=${locale}&download=1`} className="hover:underline">
        {t('docs.downloadReference')}</a>
    </div>
  </div>;
}

/** Public installation workspace; only the issue/history actions require a session. */
export function InstallWorkbench() {
  const { t,locale } = useI18n();
  const origin = useDocOrigin();
  const model = useSkillInstall();
  const form = useInstallForm(model);
  const normalizedName = form.name.replace(/[\u0000-\u001f\u007f]/g,'').trim();
  const validName = form.name === '' || (normalizedName.length > 0 && normalizedName.length <= 64);
  const input = origin ? {baseUrl:origin,target:form.target,locale,
    ...(form.name ? {name:form.name} : {})} : null;
  const isRevoking = form.revoking?.status === 'completed';
  return <div className="mx-auto w-full min-w-0 max-w-[1120px] pb-10">
    <header className="mb-8 border-b border-border pb-6">
      <p className="mb-3 flex items-center gap-2 text-[10px] font-semibold
        tracking-[0.16em] text-brand">
        <Download size={13} aria-hidden="true" />{t('install.eyebrow')}</p>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t('install.title')}</h1>
      <p className="mt-3 text-sm leading-6 text-muted">{t('install.subtitle')}</p>
    </header>
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className="min-w-0 space-y-6 self-start rounded-xl border border-border
        bg-surface p-5 sm:p-6">
        <h2 className="text-sm font-semibold">{t('install.configure')}</h2>
        <InstallFields form={form} origin={origin} busy={model.busy} validName={validName} />
        {(!validName || model.error) && <p id="install-form-error" role="alert"
          className="text-xs text-danger">
          {t(model.error ?? 'install.error.invalidRequest')}</p>}
        <InstallCommandCard model={model} input={input} shell={form.shell}
          replaceCredentials={form.replace} validName={validName} />
      </section>
      <div className="min-w-0"><InstallStatusCard model={model} onRevoke={form.setRevoking} />
        <InstallHelp /></div>
    </div>
    {model.owner && <InstallHistory records={model.history} onRevoke={form.setRevoking}
      busy={model.busy} />}
    <ConfirmDialog open={!!form.pending || !!form.revoking} destructive busy={model.busy}
      error={model.error ? t(model.error) : null} onCancel={form.cancel}
      title={t(isRevoking ? 'install.revokeTitle':'install.confirmTitle')}
      description={t(isRevoking ? 'install.revokeBody':'install.confirmBody')}
      onConfirm={() => void form.confirm()} />
  </div>;
}
