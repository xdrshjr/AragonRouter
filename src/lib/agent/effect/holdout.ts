import { fnv1a } from '@/lib/agent/gene/hashvec';

/** Deterministic per conversation: the same conversation stays in the same arm. */
export function isHeldOut(convKey: string, percent: number): boolean {
  if (percent <= 0) return false;
  return fnv1a(`holdout:${convKey}`) % 100 < percent;
}
