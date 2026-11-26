'use client';

import { useEffect, useMemo, useState } from 'react';
import { BookOpen, List } from 'lucide-react';
import { useI18n } from '@/i18n/LocaleProvider';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { useConsoleNavigation } from '@/components/console/console-navigation-context';
import { buildDocSearchIndex, searchDocSections } from '@/shared/api-docs/search';
import { renderReferenceMarkdown } from '@/shared/api-docs/markdown';
import { DOCS_VERSION } from '@/shared/api-docs/catalog';
import { buildAgentInstallPrompt } from '@/shared/api-docs/install-command';
import { DocsToc } from './DocsToc';
import { DocSectionView } from './DocSectionView';
import { DocCopyAction } from './DocCodeExample';
import { AgentSkillCard } from './AgentSkillCard';
import { GatewayBaseUrlCard } from '@/components/console/gateway/GatewayBaseUrlCard';
import { useGatewayOrigin } from '@/components/console/gateway/use-gateway-origin';
import { useDocLocation } from './use-doc-location';
import type { DocSection, SnippetLanguage } from '@/shared/api-docs/types';

function useTocSearchEscape(isOpen: boolean, query: string, setQuery: (query: string) => void) {
  useEffect(() => {
    if (!isOpen || !query) return;
    // Drawer listens on document capture; handle search Escape earlier at window capture.
    const clearSearch = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !(event.target instanceof HTMLInputElement)
        || event.target.type !== 'search') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setQuery('');
    };
    window.addEventListener('keydown', clearSearch, true);
    return () => window.removeEventListener('keydown', clearSearch, true);
  }, [isOpen, query, setQuery]);
}

/**
 * Public API reference backed by the same content as Markdown and Agent downloads.
 *
 * `initialOrigin` is the deployment origin the server already derived. It is optional so
 * that a static render (tests, and any caller without a request) still works, and it is
 * passed to `useGatewayOrigin` as the real value rather than a constant `null`: that is
 * what lets the first frame show the actual base URLs instead of a placeholder that is
 * swapped out after mount.
 */
export function DocsWorkbench({ initialSections, initialOrigin = null, configuredOrigin = null }: {
  initialSections: readonly DocSection[];
  initialOrigin?: string | null;
  configuredOrigin?: string | null;
}) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState('');
  const [language, setLanguage] = useState<SnippetLanguage>('curl');
  const [isTocOpen, setIsTocOpen] = useState(false);
  const navigation = useConsoleNavigation();
  const origin = useGatewayOrigin(initialOrigin);
  const location = useDocLocation(initialSections);
  const index = useMemo(() => buildDocSearchIndex(initialSections, t), [initialSections, t]);
  const matchedIds = searchDocSections(index, query);
  useEffect(() => { if (navigation.isNavOpen) setIsTocOpen(false); }, [navigation.isNavOpen]);
  useTocSearchEscape(isTocOpen, query, setQuery);
  const toc = <DocsToc sections={initialSections} matchedIds={matchedIds}
    activeSectionId={location.activeSectionId} query={query} onQueryChange={setQuery}
    onNavigate={(id) => { setIsTocOpen(false); location.navigateToSection(id); }} />;
  return <div className="min-w-0">
    <header className="mb-8 border-b border-border pb-7">
      <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-brand/20
        bg-brand/5 px-2.5 py-1 text-[10px] font-medium text-brand">
        <BookOpen size={12} aria-hidden="true" />{t('docs.publicBadge')}
        <span className="mono border-l border-brand/20 pl-2">v{DOCS_VERSION}</span>
      </div>
      <h1 className="text-3xl font-semibold tracking-tight text-text sm:text-4xl">
        {t('docs.title')}
      </h1>
      <p className="mt-3 max-w-2xl text-sm leading-7 text-muted">{t('docs.subtitle')}</p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <DocCopyAction value={origin ? buildAgentInstallPrompt(locale, origin) : ''}
          label={t('docs.copyAgent')} disabled={!origin}
          className="border-brand bg-brand text-on-brand hover:bg-brand-hover" />
        <DocCopyAction value={renderReferenceMarkdown(locale)} label={t('docs.copyAll')} />
        <a href={`/api/docs/reference?lang=${locale}&download=1`}
          className="text-xs text-brand hover:underline">{t('docs.downloadReference')}</a>
        <Button size="sm" className="min-h-10 lg:hidden"
          leftIcon={<List size={13} aria-hidden="true" />}
          onClick={() => { navigation.closeNav(); setIsTocOpen(true); }}>{t('docs.toc')}</Button>
      </div>
    </header>
    <GatewayBaseUrlCard initialOrigin={initialOrigin} variant="docs"
      configuredOrigin={configuredOrigin} />
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(168px,1fr)_minmax(0,5fr)]">
      <aside className="sticky top-24 hidden max-h-[calc(100dvh-7rem)] min-w-0 self-start
        overflow-y-auto pb-4 lg:block">{toc}</aside>
      <article aria-label={t('docs.overview')} className="min-w-0">
        <AgentSkillCard origin={origin} />
        {initialSections.map((section) => <DocSectionView key={section.id} section={section}
          language={language} onLanguageChange={setLanguage} origin={origin} />)}
      </article>
    </div>
    <Drawer open={isTocOpen && !navigation.isNavOpen} onClose={() => setIsTocOpen(false)}
      title={t('docs.toc')}>{toc}</Drawer>
  </div>;
}
