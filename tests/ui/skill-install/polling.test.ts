import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { InstallSummary } from '@/shared/skill-install/types';

interface HookSlot {
  initialized?: boolean; value?: unknown; dependencies?: readonly unknown[];
  cleanup?: () => void; setValue?: (value: unknown) => void;
}

// This effect harness keeps hook state and cleanup ordering without adding a DOM dependency.
const hooks = vi.hoisted(() => {
  const slots: HookSlot[] = [];
  let cursor = 0;
  let effects: Array<() => void> = [];
  const next = () => slots[cursor++] ?? (slots[cursor - 1] = {});
  const unchanged = (left?: readonly unknown[], right?: readonly unknown[]) =>
    !!left && !!right && left.length === right.length
      && left.every((value, index) => Object.is(value, right[index]));
  return {
    begin() { cursor = 0; },
    flush() { const pending = effects; effects = []; pending.forEach((effect) => effect()); },
    dispose() { slots.forEach((slot) => slot.cleanup?.()); slots.length = 0; effects = []; },
    useState(initial: unknown) {
      const slot = next();
      if (!slot.initialized) {
        slot.value = initial; slot.initialized = true;
        slot.setValue = (value: unknown) => {
          slot.value = typeof value === 'function'
            ? (value as (previous: unknown) => unknown)(slot.value) : value;
        };
      }
      return [slot.value, slot.setValue];
    },
    useRef(initial: unknown) {
      const slot = next();
      if (!slot.initialized) { slot.value = { current: initial }; slot.initialized = true; }
      return slot.value;
    },
    useCallback(callback: unknown, dependencies: readonly unknown[]) {
      const slot = next();
      if (!unchanged(slot.dependencies, dependencies)) {
        slot.value = callback; slot.dependencies = dependencies;
      }
      return slot.value;
    },
    useEffect(callback: () => void | (() => void), dependencies?: readonly unknown[]) {
      const slot = next();
      if (unchanged(slot.dependencies, dependencies)) return;
      slot.dependencies = dependencies;
      effects.push(() => { slot.cleanup?.(); slot.cleanup = callback() || undefined; });
    },
  };
});
const api = vi.hoisted(() => ({ create: vi.fn(), get: vi.fn(), list: vi.fn(), revoke: vi.fn() }));
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useState: hooks.useState, useRef: hooks.useRef,
  useCallback: hooks.useCallback, useEffect: hooks.useEffect,
}));
vi.mock('@/components/auth/AuthProvider', () => ({
  useAuth: () => ({ status: 'authenticated', user: { id: 'owner' } }),
}));
vi.mock('@/components/console/api', () => ({
  ApiError: class extends Error {}, createSkillInstallation: api.create,
  getSkillInstallation: api.get, listSkillInstallations: api.list,
  revokeSkillInstallation: api.revoke,
}));
import { useSkillInstall } from '@/components/console/install/use-skill-install';

const installation: InstallSummary = {
  id: 'a'.repeat(32), target: 'codex', locale: 'en', baseUrl: 'https://router.example',
  name: 'Agent Skill', status: 'issued', serverNow: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z', expiresAt: '2026-01-01T00:10:00.000Z',
  claimedAt: null, confirmedAt: null, key: null,
};
function render() {
  hooks.begin();
  const model = useSkillInstall();
  hooks.flush();
  return model;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { hidden: false, addEventListener() {}, removeEventListener() {} });
  Object.values(api).forEach((method) => method.mockReset());
  api.list.mockResolvedValue([]);
  api.create.mockResolvedValue({ installation, ticket: installation.id + '.' + 'b'.repeat(43) });
});
afterEach(() => { hooks.dispose(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('ignores an old polling failure after revocation starts', async () => {
  let model = render();
  await model.generate({ target: 'codex', locale: 'en', baseUrl: installation.baseUrl });
  model = render();
  const oldPoll = deferred<InstallSummary>();
  const revocation = deferred<void>();
  api.get.mockReturnValueOnce(oldPoll.promise)
    .mockResolvedValue({ ...installation, status: 'revoked' });
  api.revoke.mockReturnValue(revocation.promise);
  await vi.advanceTimersByTimeAsync(2000);
  expect(api.get).toHaveBeenCalledTimes(1);
  const cancelling = model.revoke(installation.id);
  oldPoll.reject(new Error('The previous poll failed'));
  await vi.advanceTimersByTimeAsync(0);
  try {
    model = render();
    expect(model.busy).toBe(true);
    expect(model.unknown).toBe(false);
  } finally {
    revocation.resolve();
    await cancelling;
  }
});
