import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { InstallWorkbench } from '@/components/console/install/InstallWorkbench';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('install.title') };
}

export default function InstallPage() { return <InstallWorkbench />; }
