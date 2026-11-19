import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DocsWorkbench } from '@/components/console/docs/DocsWorkbench';
import { getApiDocSections } from '@/shared/api-docs/catalog';
import { buildDocSearchIndex, searchDocSections } from '@/shared/api-docs/search';
import { createTranslator } from '@/i18n/translate';
import { LocaleProvider } from '@/i18n/LocaleProvider';

describe('readable API documentation', () => {
  it.each(['en', 'zh-CN'] as const)('renders complete %s content before client mount', (locale) => {
    const html = renderToStaticMarkup(<LocaleProvider initialLocale={locale}>
      <DocsWorkbench initialSections={getApiDocSections()} />
    </LocaleProvider>);
    for (const section of getApiDocSections()) expect(html).toContain(`id="${section.id}"`);
    expect(html).toContain('/api/v1/media/audio/speech');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('disabled');
    expect(html).not.toMatch(/docs\.(?:title|subtitle|copyAll)/);
    expect(html).not.toContain('type="password"');
  });
  it('searches literal paths and fields while keeping the full body', () => {
    const index = buildDocSearchIndex(getApiDocSections(), createTranslator('en').t);
    expect(searchDocSections(index, '/audio/speech').length).toBeGreaterThan(0);
    expect(searchDocSections(index, '[a-z]+')).toEqual([]);
    expect(searchDocSections(index, '')).toHaveLength(getApiDocSections().length);
  });
});
