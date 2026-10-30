import type { Metadata } from 'next';
import { RoutesPanel } from '@/components/console/routes/RoutesPanel';

export const metadata: Metadata = {
  title: 'Routes',
};

/**
 * `/console/routes` - the model-route console (C-ADMIN-ROUTE-API).
 *
 * A thin wrapper like every other console page: identity, permissions and every request
 * live in `RoutesPanel`. The nav entry is `adminOnly`, so the shell answers a `member` who
 * types this URL with `AdminRequiredMask` instead of mounting the panel; the panel repeats
 * the check anyway, because a page that reads `/api/admin/**` must never depend on a rail
 * being right.
 */
export default function ModelRoutesPage(): React.ReactNode {
  return <RoutesPanel />;
}
