import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { IntelligencePanel } from '@/components/console/intelligence/IntelligencePanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('intelligence.page.title') };
}

/**
 * `/console/intelligence` - the administrator console of the Agent layer.
 *
 * A thin wrapper like every other console page: identity, permissions and every request live in
 * `IntelligencePanel`. The nav entry is `adminOnly`, so the shell answers a `member` who types
 * this URL with `AdminRequiredMask`; the panel repeats the check, because a page that reads
 * `/api/admin/**` must never depend on a rail being right.
 */
export default function IntelligencePage(): React.ReactNode {
  return <IntelligencePanel />;
}
