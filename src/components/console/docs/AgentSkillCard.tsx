'use client';

import { useEffect, useState } from 'react';
import { Terminal, Download } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';
import { DocCopyAction } from './DocCodeExample';
import { buildAgentInstallPrompt, buildSkillInstallCommand, SKILL_TARGETS }
  from '@/shared/api-docs/install-command';
import type { AgentTarget, InstallShell } from '@/shared/api-docs/types';

/** Project-only installation and portable downloads, with no credential input. */
export function AgentSkillCard({ origin }: { origin: string | null }) {
  const { t, locale } = useI18n();
  const [target, setTarget] = useState<AgentTarget>('codex');
  const [shell, setShell] = useState<InstallShell>('posix');
  useEffect(() => {
    if (/Win/i.test(navigator.platform)) setShell('powershell');
  }, []);
  const command = origin ? buildSkillInstallCommand(target, shell, locale, origin) : '';
  const prompt = origin ? buildAgentInstallPrompt(locale, origin) : '';
  return <aside aria-labelledby="docs-agent-title"
    className="mb-10 min-w-0 rounded-xl border border-brand/25 bg-surface p-4 sm:p-6">
    <div className="mb-3 flex items-center gap-2 text-brand">
      <Terminal size={17} aria-hidden="true" />
      <h2 id="docs-agent-title" className="text-sm font-semibold">{t('docs.agentTitle')}</h2>
    </div>
    <p className="text-xs leading-6 text-muted">{t('docs.agentDescription')}</p>
    <div className="my-4 flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-xs text-muted">
        <span className="block">{t('docs.agentTarget')}</span>
        <select value={target} onChange={(event) => setTarget(event.target.value as AgentTarget)}
          className="rounded-md border border-border bg-bg p-2 text-text">
          {Object.keys(SKILL_TARGETS).map((name) =>
            <option key={name} value={name}>{name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-xs text-muted">
        <span className="block">{t('docs.installShell')}</span>
        <select value={shell} onChange={(event) => setShell(event.target.value as InstallShell)}
          className="rounded-md border border-border bg-bg p-2 text-text">
          <option value="posix">POSIX</option><option value="powershell">PowerShell</option>
        </select>
      </label>
      <DocCopyAction value={command} label={t('docs.copyCommand')} disabled={!origin} />
      <DocCopyAction value={prompt} label={t('docs.copyAgent')} disabled={!origin} />
    </div>
    {origin ? <pre aria-label={t('docs.installCommand')}
      className="mono max-h-52 overflow-auto rounded-md border border-border bg-bg p-3
        text-[11px] leading-5 text-muted"><code>{command}</code></pre>
      : <p className="text-xs text-muted">{t('docs.originPending')}</p>}
    <p className="mt-3 text-[11px] leading-5 text-muted">{t('docs.installNote')}</p>
    <code className="mono mt-2 block break-all text-[11px] text-brand">
      {SKILL_TARGETS[target]}
    </code>
    <div className="mt-4 flex flex-wrap gap-4 text-xs text-brand">
      <a href={`/api/docs/skill?lang=${locale}&download=1`}
        className="inline-flex items-center gap-1">
        <Download size={12} aria-hidden="true" />{t('docs.downloadSkill')}
      </a>
      <a href={`/api/docs/reference?lang=${locale}&download=1`}>{t('docs.downloadReference')}</a>
    </div>
    <p className="mt-4 border-t border-border pt-3 text-xs leading-6 text-muted">
      {t('docs.agentNext')}
    </p>
  </aside>;
}
