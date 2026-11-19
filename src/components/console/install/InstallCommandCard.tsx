'use client';

import { useEffect, useRef, useState } from 'react';
import { Copy, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n/LocaleProvider';
import { buildConnectedAgentPrompt, buildConnectedInstallCommand,
  type ConnectedCommandOptions } from '@/shared/skill-install/commands';
import type { SkillInstallModel } from './use-skill-install';
import type { InstallInput } from '@/shared/skill-install/types';
import type { InstallShell } from '@/shared/api-docs/types';

interface CommandProps {
  model: SkillInstallModel; input: InstallInput | null; shell: InstallShell;
  replaceCredentials: boolean; validName: boolean;
}
const PREVIEW_TICKET = '0'.repeat(32) + '.' + 'x'.repeat(43);

function useCommandCopy(props: CommandProps) {
  const { model, input, shell, replaceCredentials } = props;
  const [manual, setManual] = useState('');
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const lastKind = useRef(false);
  useEffect(() => { setManual(''); setFailed(false); setCopied(false); },
    [model.summary?.id,model.summary?.status,model.owner]);
  async function content(agent: boolean) {
    if (!input) return '';
    if (!model.owner) { model.auth.openLogin(); return ''; }
    const issued = await model.generate(input);
    if (!issued || model.identity.current !== model.owner
      || model.secret.current !== issued.ticket) return '';
    const bound = issued.installation;
    const options: ConnectedCommandOptions = { target:bound.target,locale:bound.locale,
      origin:bound.baseUrl,ticket:issued.ticket,shell,replaceCredentials };
    return agent ? buildConnectedAgentPrompt(options) : buildConnectedInstallCommand(options);
  }
  async function copy(agent: boolean) {
    setCopied(false); lastKind.current = agent;
    const value = await content(agent);
    if (!value) return;
    try { await navigator.clipboard.writeText(value); setFailed(false); setCopied(true); }
    catch { setFailed(true); }
  }
  async function showManual() {
    const value = await content(lastKind.current);
    if (value) setManual(value);
  }
  return { manual,setManual,failed,copied,copy,showManual };
}

/** Secret-free preview; the only DOM exception is an explicitly opened temporary dialog. */
export function InstallCommandCard(props: CommandProps) {
  const { model,input,shell,replaceCredentials,validName } = props;
  const { t } = useI18n();
  const copy = useCommandCopy(props);
  const manualInput = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!copy.manual) return;
    const frame = requestAnimationFrame(() => {
      manualInput.current?.focus(); manualInput.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [copy.manual]);
  const bound = model.summary && model.canCopy ? model.summary : input;
  let preview = '';
  try {
    if (bound) preview = buildConnectedInstallCommand({target:bound.target,locale:bound.locale,
      origin:bound.baseUrl,ticket:PREVIEW_TICKET,shell,replaceCredentials})
      .replace(PREVIEW_TICKET,t('install.ticketPlaceholder'));
  } catch { preview = t('install.error.insecureOrigin'); }
  const ended = !!model.summary && !model.canCopy;
  const disabled = !input || !validName || model.busy || model.auth.status === 'loading'
    || (ended && !!model.owner) || (model.unknown && !model.summary);
  return <section className="min-w-0 space-y-4 border-t border-border pt-5">
    <div className="flex flex-wrap gap-2">
      <Button variant="primary" disabled={disabled} loading={model.busy}
        leftIcon={<Copy size={14} aria-hidden="true" />} onClick={() => void copy.copy(true)}>
        {model.owner ? t('install.generate') : t('install.login')}
      </Button>
      <Button disabled={disabled || !model.owner}
        leftIcon={<Terminal size={14} aria-hidden="true" />}
        onClick={() => void copy.copy(false)}>{t('docs.copyCommand')}</Button>
    </div>
    <div aria-live="polite" className="text-xs">
      {copy.copied && <span className="text-brand">{t('docs.copied')}</span>}
      {copy.failed && <p className="text-danger">{t('install.copyFailed')}{' '}
        <Button variant="link" size="sm" onClick={() => void copy.showManual()}>
          {t('install.manual')}</Button></p>}
    </div>
    {preview ? <pre aria-label={t('docs.installCommand')}
      className="mono max-h-64 w-full overflow-auto rounded-lg border border-border bg-bg
        p-4 text-[11px] leading-5 text-muted"><code>{preview}</code></pre>
      : <p className="text-xs text-muted">{t('docs.originPending')}</p>}
    <p className="text-xs leading-6 text-muted">{t('install.trust')}</p>
    <Modal open={!!copy.manual && model.canCopy} title={t('install.manual')}
      description={t('install.manualHint')} onClose={() => copy.setManual('')}>
      <textarea ref={manualInput} readOnly value={copy.manual} aria-label={t('docs.installCommand')}
        onFocus={(event) => event.target.select()}
        className="mono h-64 w-full rounded-md border border-border bg-bg p-3 text-xs text-text" />
    </Modal>
  </section>;
}
