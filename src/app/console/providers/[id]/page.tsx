import type { Metadata } from 'next';
import { ProviderPoolPanel } from '@/components/console/providers/ProviderPoolPanel';

export const metadata: Metadata = {
  title: 'Provider keys',
};

interface ProviderKeysPageProps {
  params: Promise<{ id: string }>;
}

/**
 * `/console/providers/[id]` - the key pool of one provider.
 *
 * A thin wrapper like every console page: identity, permissions and every request live in
 * `ProviderPoolPanel`. The path sits under the `adminOnly` `/console/providers` entry, so
 * the shell masks it for a member before the panel mounts.
 */
export default async function ProviderKeysPage({
  params,
}: ProviderKeysPageProps): Promise<React.ReactNode> {
  const { id } = await params;
  return <ProviderPoolPanel providerId={id} />;
}
