import { getAgentLayerMode } from '@/lib/env';
import { queryOne } from '@/lib/db';
import { getUserById } from '@/lib/users';
import { loadAgentConfig } from '@/lib/agent/config';
import { isTierAllowed } from '@/lib/agent/policy-repo';
import { getPrefs } from '@/lib/agent/prefs';
import { AGENT_FEATURES } from '@/lib/agent/types';

export interface InboxCountDto {
  /** False: the sidebar must not render a badge at all. */
  available: boolean;
  count: number;
}

const UNAVAILABLE: InboxCountDto = { available: false, count: 0 };

function isInboxVisible(userId: string): boolean {
  if (getAgentLayerMode() !== 'on' || !loadAgentConfig().enabled) return false;
  if (getPrefs(userId).disabledByAdmin) return false;
  const user = getUserById(userId);
  if (!user) return false;
  if (user.role === 'admin') return true;
  return AGENT_FEATURES.some((feature) => isTierAllowed(feature, user.tier));
}

/** Candidate genes plus pending memories of one member: a single statement, own rows only. */
export function inboxCountFor(userId: string): InboxCountDto {
  if (!isInboxVisible(userId)) return UNAVAILABLE;
  const row = queryOne<{ genes: number; memories: number }>(
    `SELECT
       (SELECT COUNT(*) FROM agent_genes WHERE user_id = ? AND status = 'candidate') AS genes,
       (SELECT COUNT(*) FROM agent_memories WHERE user_id = ? AND status = 'pending') AS memories`,
    [userId, userId],
  );
  return { available: true, count: Number(row?.genes ?? 0) + Number(row?.memories ?? 0) };
}
