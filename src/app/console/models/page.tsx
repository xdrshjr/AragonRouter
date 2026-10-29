import type { Metadata } from 'next';
import { ModelsPanel } from '@/components/console/ModelsPanel';

export const metadata: Metadata = {
  title: 'Models',
};

/**
 * `/console/models` - the model catalog and its three-tier authorization matrix
 * (C-MODELS-WIRE).
 *
 * A thin wrapper like every other console page: identity, permissions and every request
 * live in `ModelsPanel`, which reads the auth context and renders the
 * "administrator access required" notice for a guest or a member instead of a matrix
 * nobody would let them read.
 */
export default function ModelsPage(): React.ReactNode {
  return <ModelsPanel />;
}
