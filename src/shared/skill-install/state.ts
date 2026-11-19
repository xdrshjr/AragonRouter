import type { InstallSummary } from './types';

export function isPendingInstallation(summary: InstallSummary | null): boolean {
  return summary !== null && ['issued', 'claimed'].includes(summary.status);
}

/** Elapsed is monotonic time since the response was received, never a wall-clock delta. */
export function remainingInstallMs(summary: InstallSummary, elapsed: number): number {
  return Math.max(0, Date.parse(summary.expiresAt) - Date.parse(summary.serverNow)
    - Math.max(0, elapsed));
}

export function canCopyInstallation(summary: InstallSummary, elapsed: number): boolean {
  return isPendingInstallation(summary) && remainingInstallMs(summary, elapsed) > 0;
}

export interface InstallRequestIdentity { userId: string | null; requestId: number }

export function acceptsInstallResponse(
  current: InstallRequestIdentity, incoming: InstallRequestIdentity,
): boolean {
  return current.userId !== null && current.userId === incoming.userId
    && current.requestId === incoming.requestId;
}
