import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocaleProvider } from '@/i18n/LocaleProvider';
import { InstallWorkbench } from '@/components/console/install/InstallWorkbench';
it.each(['en','zh-CN'] as const)('renders the public %s page without credentials', (locale) => {
  const html = renderToStaticMarkup(<LocaleProvider initialLocale={locale}>
    <InstallWorkbench /></LocaleProvider>);
  expect(html).toContain(locale === 'en' ? 'Install Agent Skill':'安装 Agent Skill');
  expect(html).toContain(locale === 'en' ? 'Sign in':'登录');
  expect(html).not.toContain('apiKey');
  expect(html).toContain('PowerShell');
});
