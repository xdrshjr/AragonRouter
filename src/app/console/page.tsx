import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { resolveRequestOrigin } from '@/gateway-origin/server';
import { OverviewLanding } from '@/components/console/gateway/OverviewLanding';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('nav.overview.label') };
}

/** `/console` - the deployment's base URLs, then KPIs, usage chart and recent requests. */
export default async function ConsoleOverviewPage(): Promise<React.ReactNode> {
  // The session gate lives in `layout.tsx`, so it runs before this page renders. The origin
  // is resolved here rather than inside a panel so the first frame can show a real address
  // instead of a placeholder that is replaced a moment later.
  const origin = await resolveRequestOrigin();
  return <OverviewLanding initialOrigin={origin} />;
}
