import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { MediaStudio } from '@/components/console/media/MediaStudio';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('media.page.title') };
}

/**
 * `/console/media` - the member Studio (image, video, voice, search and "my assets").
 *
 * A thin wrapper like every other console page. The nav entry is `requiresAuth`, so the shell
 * opens it for any signed-in account and answers a guest with its sign-in mask before this
 * component is ever mounted; every request the Studio makes is scoped to the caller by the
 * server.
 */
export default function MediaStudioPage(): React.ReactNode {
  return <MediaStudio />;
}
