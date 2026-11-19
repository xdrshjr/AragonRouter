import { expect, it } from 'vitest';
import { canCopyInstallation, remainingInstallMs, isPendingInstallation,
  acceptsInstallResponse } from '@/shared/skill-install/state';
import type { InstallSummary } from '@/shared/skill-install/types';
const summary = { status:'issued',serverNow:'2026-01-01T00:00:00.000Z',
  expiresAt:'2026-01-01T00:10:00.000Z' } as InstallSummary;
it('uses elapsed monotonic time rather than the browser wall clock', () => {
  expect(remainingInstallMs(summary,60000)).toBe(540000);
  expect(canCopyInstallation({...summary,status:'completed'},0)).toBe(false);
  expect(canCopyInstallation(summary,600001)).toBe(false);
  expect(isPendingInstallation(summary)).toBe(true);
});
it('drops old results after an account or request changes', () => {
  expect(acceptsInstallResponse({userId:'one',requestId:2},
    {userId:'one',requestId:1})).toBe(false);
  expect(acceptsInstallResponse({userId:'one',requestId:2},
    {userId:'two',requestId:2})).toBe(false);
});
