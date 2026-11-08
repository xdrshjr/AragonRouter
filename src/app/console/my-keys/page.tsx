import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { MyKeysPanel } from '@/components/console/MyKeysPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('nav.myKeys.label') };
}

/**
 * `/console/my-keys` - self-service client credentials (C-ME-KEYS-WIRE).
 *
 * The only console page a `member` may use: it reads `/api/me/keys/**`, which is scoped
 * to the caller's own keys, so the shell opens it for any signed-in account and shows a
 * guest the sign-in mask.
 */
export default function MyKeysPage(): React.ReactNode {
  return <MyKeysPanel />;
}
