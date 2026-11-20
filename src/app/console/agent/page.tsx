import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { AgentPanel } from '@/components/console/agent/AgentPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('agent.page.title') };
}

/**
 * `/console/agent` - the member's own genes, memories, inbox, activity and preferences.
 *
 * A thin wrapper like every other console page. The nav entry is `requiresAuth`, so the shell
 * opens it for any signed-in account and answers a guest with its sign-in mask before this
 * component is mounted; every request the panel makes is scoped to the caller by the server.
 */
export default function AgentPage(): React.ReactNode {
  return <AgentPanel />;
}
