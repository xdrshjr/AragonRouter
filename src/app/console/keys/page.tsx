import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { KeysPanel } from '@/components/console/KeysPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('nav.keys.label') };
}

/** `/console/keys` - create, list (prefix only) and revoke client keys (C5). */
export default function KeysPage(): React.ReactNode {
  return <KeysPanel />;
}
