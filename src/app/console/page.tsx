import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { OverviewPanel } from '@/components/console/OverviewPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('nav.overview.label') };
}

/** `/console` - KPI cards, usage chart and recent requests (C7 + C8). */
export default function ConsoleOverviewPage(): React.ReactNode {
  // The session gate lives in `layout.tsx`, so it runs before this page renders.
  return <OverviewPanel />;
}
