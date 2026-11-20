import { describe, expect, it, vi } from 'vitest';
import { FastBreaker } from '@/lib/agent/fast/breaker';

const settings = { maxConsecutiveFailures: 5, cooldownSec: 300 };

describe('FastBreaker (AC-28)', () => {
  it('opens after five consecutive transient failures and alerts once', () => {
    const breaker = new FastBreaker(() => 0);
    const listener = vi.fn();
    breaker.setOpenListener(listener);
    for (let i = 0; i < 4; i += 1) breaker.recordFailure('timeout', settings);
    expect(breaker.isOpen(settings)).toBe(false);
    breaker.recordFailure('upstream_error', settings);
    expect(breaker.isOpen(settings)).toBe(true);
    expect(breaker.snapshot(settings)).toMatchObject({
      state: 'open',
      failures: 5,
      lastFailure: 'upstream_error',
    });
    expect(listener).toHaveBeenCalledOnce();
    expect(breaker.tryAcquire(settings)).toBe(false);
  });

  it('does not count aborted calls and resets the streak on success', () => {
    const breaker = new FastBreaker(() => 0);
    for (let i = 0; i < 10; i += 1) breaker.recordFailure('aborted', settings);
    expect(breaker.snapshot(settings).state).toBe('closed');
    for (let i = 0; i < 4; i += 1) breaker.recordFailure('timeout', settings);
    breaker.recordSuccess();
    breaker.recordFailure('timeout', settings);
    expect(breaker.snapshot(settings).state).toBe('closed');
  });

  it('lets one probe through after the cooldown and closes on success', () => {
    let now = 0;
    const breaker = new FastBreaker(() => now);
    for (let i = 0; i < 5; i += 1) breaker.recordFailure('timeout', settings);
    now = 300_000;
    expect(breaker.snapshot(settings).state).toBe('half_open');
    expect(breaker.tryAcquire(settings)).toBe(true);
    expect(breaker.tryAcquire(settings)).toBe(false);
    breaker.recordSuccess();
    expect(breaker.snapshot(settings).state).toBe('closed');
  });

  it('re-opens when the probe fails and an admin reset closes it at once', () => {
    let now = 0;
    const breaker = new FastBreaker(() => now);
    for (let i = 0; i < 5; i += 1) breaker.recordFailure('timeout', settings);
    now = 300_000;
    breaker.tryAcquire(settings);
    breaker.recordFailure('timeout', settings);
    expect(breaker.snapshot(settings).state).toBe('open');
    breaker.reset();
    expect(breaker.isOpen(settings)).toBe(false);
  });
});
