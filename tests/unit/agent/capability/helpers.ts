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

/**
 * The capability layer with the round-2 shape: the deterministic arrival menu and the failure
 * closure are **off** unless a test turns them on, because these suites assert round-2 card and
 * reminder bytes. `menu.test.ts` and the closure suites opt in through the same patch.
 */
export function enableCapability(patch: Record<string, unknown> = {}): void {
  saveAgentConfig(
    mergeAgentConfig(loadAgentConfig(), {
      enabled: true,
      defaults: { reflection: true },
      capability: {
        enabled: true,
        menu: { enabled: false },
        failureRecovery: { enabled: false },
        ...patch,
      },
    }),
  );
}
