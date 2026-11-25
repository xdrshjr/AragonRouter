import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { SkillsPanel } from '@/components/console/skills/SkillsPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('skill.page.title') };
}

/**
 * `/console/skills` - the platform skill library: a member's own skills, an administrator's
 * platform library, review queue, settings, dry run and statistics.
 *
 * A thin wrapper like every other console page. The nav entry is `requiresAuth`, so the shell
 * opens it for any signed-in account and answers a guest with its sign-in mask before this
 * component is mounted; the panel then splits by role.
 */
export default function SkillsPage(): React.ReactNode {
  return <SkillsPanel />;
}
