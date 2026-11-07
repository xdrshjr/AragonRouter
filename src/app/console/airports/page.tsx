import type { Metadata } from 'next';
import { AirportsPanel } from '@/components/console/airports/AirportsPanel';

export const metadata: Metadata = {
  title: 'Airports',
};

/**
 * `/console/airports` - the airport egress console (C-EGRESS).
 *
 * A thin wrapper like every other console page: identity, permissions and every request
 * live in `AirportsPanel`. The nav entry is `adminOnly`, so the shell answers a `member` who
 * types this URL with `AdminRequiredMask` instead of mounting the panel; the panel repeats
 * the check anyway, because a page that reads `/api/admin/**` must never depend on a rail
 * being right.
 */
export default function AirportsPage(): React.ReactNode {
  return <AirportsPanel />;
}
