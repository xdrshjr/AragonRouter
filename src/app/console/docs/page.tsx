import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { getApiDocSections } from '@/shared/api-docs/catalog';
import { DocsWorkbench } from '@/components/console/docs/DocsWorkbench';

/** Translate the page title without accessing business configuration. */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('docs.metaTitle') };
}

/** Guests receive the same complete reference while their session is resolving. */
export default async function DocsPage() {
  await getServerTranslator();
  return <DocsWorkbench initialSections={getApiDocSections()} />;
}
