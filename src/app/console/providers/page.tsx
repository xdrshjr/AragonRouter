import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { ProvidersPanel } from '@/components/console/ProvidersPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('nav.providers.label') };
}

/** `/console/providers` - CRUD, enable toggle and connectivity test (C6). */
export default function ProvidersPage(): React.ReactNode {
  return <ProvidersPanel />;
}
