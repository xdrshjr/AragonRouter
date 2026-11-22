import type { Metadata } from 'next';
import { getServerTranslator } from '@/i18n/server';
import { SubscriptionsPanel } from '@/components/console/subscriptions/SubscriptionsPanel';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getServerTranslator();
  return { title: t('billing.admin.pageTitle') };
}

/**
 * `/console/subscriptions` - the administrator's subscription management: overview, every
 * member's subscription, orders, the plan catalog and the audit timeline.
 *
 * A thin wrapper. The nav entry is `adminOnly`, so the shell answers a `member` who types the
 * URL with its administrator mask; the panel repeats the check, because a page that reads
 * `/api/admin/**` must never depend on the rail being right.
 */
export default function SubscriptionsPage(): React.ReactNode {
  return <SubscriptionsPanel />;
}
