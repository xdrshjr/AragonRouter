import { createMemberUser } from '../../test-helpers';
import {
  invalidateAgentConfigCache,
  loadAgentConfig,
  mergeAgentConfig,
  saveAgentConfig,
} from '@/lib/agent/config';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { setCapabilityEnabled } from '@/lib/media/catalog';
import type { CapabilityId } from '@/lib/media/types';
import { addCredential, createImageProvider, createSearchProvider, resetMediaPool } from '../../media/pool-fixtures';

/** A fresh database where `ai_image` and `video_search` are switched on and ready. */
export function setupReadyMedia(): { userId: string } {
  resetMediaPool();
  invalidateAgentConfigCache();
  resetAvailabilityCacheForTests();
  const image = createImageProvider();
  addCredential(image.id, 'img');
  const search = createSearchProvider();
  addCredential(search.id, 'search');
  for (const id of ['ai_image', 'video_search'] as CapabilityId[]) setCapabilityEnabled(id, true, 'user:test');
  return { userId: createMemberUser('carol').id };
}

export function enableCapability(patch: Record<string, unknown> = {}): void {
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      defaults: { reflection: true },
      capability: { enabled: true, ...patch },
    }),
  );
}
