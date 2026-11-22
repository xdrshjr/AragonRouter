import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { BillingPanel } from '@/components/console/billing/BillingPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('billing.page.title') };
}

/**
 * `/console/billing` - the member's subscription page: current plan and usage, the plan
 * catalog, checkout and the order history.
 *
 * A thin wrapper like every other console page. The nav entry is `requiresAuth`, so the shell
 * opens it for any signed-in account and answers a guest with its sign-in mask before this
 * component is mounted; every request is scoped to the caller by the server.
 */
export default function BillingPage(): React.ReactNode {
  return <BillingPanel />;
}
