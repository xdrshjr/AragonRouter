import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { SettingsPanel } from '@/components/console/SettingsPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('nav.settings.label') };
}

/** `/console/settings` - read-only view of the effective configuration. */
export default function SettingsPage(): React.ReactNode {
  return <SettingsPanel />;
}
