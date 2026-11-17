import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { CapabilitiesPanel } from '@/components/console/capabilities/CapabilitiesPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('capability.page.title') };
}

/**
 * `/console/capabilities` - the media capability console (image, video, speech and search).
 *
 * A thin wrapper like every other console page: identity, permissions and every request live
 * in `CapabilitiesPanel`. The nav entry is `adminOnly`, so the shell answers a `member` who
 * types this URL with `AdminRequiredMask` instead of mounting the panel; the panel repeats the
 * check anyway, because a page that reads `/api/admin/**` must never depend on a rail being
 * right.
 */
export default function CapabilitiesPage(): React.ReactNode {
  return <CapabilitiesPanel />;
}
