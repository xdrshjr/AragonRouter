import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { getApiDocSections } from '@/shared/api-docs/catalog';
import { resolveConfiguredOrigin, resolveRequestOrigin } from '@/gateway-origin/server';
import { DocsWorkbench } from '@/components/console/docs/DocsWorkbench';

/** Translate the page title without accessing business configuration. */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('docs.metaTitle') };
}

/**
 * Guests receive the same complete reference while their session is resolving.
 *
 * The origin is resolved on the server so the reference opens on real base URLs; the
 * browser corrects it after mount, which is the only value that is guaranteed to work for
 * whoever is reading. The page is already dynamically rendered (it awaits the translator),
 * so reading the request headers adds nothing to its cost.
 */
export default async function DocsPage() {
  await getServerTranslator();
  const [origin, configuredOrigin] = [await resolveRequestOrigin(), resolveConfiguredOrigin()];
  return <DocsWorkbench initialSections={getApiDocSections()} initialOrigin={origin}
    configuredOrigin={configuredOrigin} />;
}
