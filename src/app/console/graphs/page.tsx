import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { GraphsPanel } from '@/components/console/graphs/GraphsPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('graph.title') };
}

/**
 * `/console/graphs`: the graph workflow workbench (spec GW §7).
 *
 * A thin wrapper like every other console page. The nav entry is `requiresAuth`, so the shell
 * opens it for any signed-in account and answers a guest with its sign-in mask before this
 * component is mounted; the panel then asks the member API for the caller's own graphs.
 */
export default function GraphsPage(): React.ReactNode {
  return <GraphsPanel />;
}
