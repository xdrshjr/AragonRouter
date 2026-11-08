import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { LogsPanel } from '@/components/console/LogsPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('nav.logs.label') };
}

/** `/console/logs` - filterable, cursor-paginated request log (C8). */
export default function LogsPage(): React.ReactNode {
  return <LogsPanel />;
}
