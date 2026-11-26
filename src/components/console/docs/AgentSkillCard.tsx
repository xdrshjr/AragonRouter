'use client';

import Link from 'next/link';
import { Terminal, Download, ArrowUpRight } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';
import { buildGatewayBaseUrls } from '@/shared/gateway-origin/pure';

/** Route connection setup to its own workspace, retaining portable public downloads. */
export function AgentSkillCard({ origin }: { origin: string | null }) {
  const { t, locale } = useI18n();
  // The card repeats the Anthropic-shaped base URL because this paragraph is specifically
  // about configuring an agent: the reader should not have to scroll back up to the table.
  const baseUrls = buildGatewayBaseUrls(origin);
  return <aside aria-labelledby="docs-agent-title"
    className="mb-10 min-w-0 rounded-xl border border-brand/25 bg-surface p-4 sm:p-6">
    <div className="mb-3 flex items-center gap-2 text-brand">
      <Terminal size={17} aria-hidden="true" />
      <h2 id="docs-agent-title" className="text-sm font-semibold">{t('docs.agentTitle')}</h2>
    </div>
    <p className="text-xs leading-6 text-muted">{t('docs.agentDescription')}</p>
    <Link href="/console/install" className="my-4 inline-flex items-center gap-2 rounded-md
      bg-brand px-4 py-2 text-xs font-medium text-on-brand hover:bg-brand-hover
      focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2
      focus-visible:outline-brand">{t('nav.install.label')}
      <ArrowUpRight size={14} aria-hidden="true" /></Link>
    {baseUrls === null
      ? <p className="text-xs text-muted">{t('docs.originPending')}</p>
      : <p className="mono mt-1 select-all break-all text-xs leading-6 text-text">
        {baseUrls.anthropic}
      </p>}
    <p className="text-xs leading-6 text-muted">{t('docs.installNote')}</p>
    <div className="mt-4 flex flex-wrap gap-4 text-xs text-brand">
      <a href={`/api/docs/skill?lang=${locale}&download=1`}
        className="inline-flex items-center gap-1 hover:underline">
        <Download size={12} aria-hidden="true" />{t('docs.downloadSkill')}</a>
      <a href={`/api/docs/reference?lang=${locale}&download=1`} className="hover:underline">
        {t('docs.downloadReference')}</a>
    </div>
    <p className="mt-4 border-t border-border pt-3 text-xs leading-6 text-muted">
      {t('docs.agentNext')}{' '}
      <a href="#llm-agent" className="text-brand hover:underline">{t('docs.agentSectionLink')}</a></p>
  </aside>;
}
