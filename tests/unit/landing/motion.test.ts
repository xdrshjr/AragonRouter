/**
 * AC-137 / AC-136 (geometry): the landing page's motion arithmetic, in plain Node.
 *
 * Everything here is a pure function of its arguments, which is what lets a tween be checked
 * against a hand-driven clock instead of `requestAnimationFrame`.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  AXIS_STEP,
  COUNT_UP_MS,
  REVEAL_MS,
  axisShare,
  axisTicks,
  easeOutCubic,
  lerp,
  niceAxis,
  tween,
  type FrameClock,
} from '@/components/landing/landing-motion';

/** A frame clock the test drives by hand: every requested callback runs on the next `advance`. */
function manualClock(): FrameClock & { advance(to: number): void } {
  let handle = 0;
  let queued = new Map<number, (time: number) => void>();
  return {
    request(callback) {
      handle += 1;
      queued.set(handle, callback);
      return handle;
    },
    cancel(target) {
      queued.delete(target);
    },
    advance(time) {
      const due = [...queued.values()];
      queued = new Map();
      for (const callback of due) callback(time);
    },
  };
}

describe('AC-137: easing', () => {
  it('starts at zero, ends at one and never moves backwards', () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    let previous = -1;
    for (let step = 0; step <= 20; step += 1) {
      const value = easeOutCubic(step / 20);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('clamps input outside the unit interval', () => {
    expect(easeOutCubic(-3)).toBe(0);
    expect(easeOutCubic(7)).toBe(1);
  });

  it('interpolates two values', () => {
    expect(lerp(1, 5, 0.5)).toBe(3);
  });
});

describe('AC-137: one cancellable tween', () => {
  it('reports the start on the first frame, the eased value in between, and the end once', () => {
    const clock = manualClock();
    const updates: number[] = [];
    const onDone = vi.fn();
    tween({
      from: 0,
      to: 10,
      durationMs: 200,
      clock,
      onUpdate: (value) => updates.push(value),
      onDone,
    });

    clock.advance(1000);
    expect(updates).toEqual([0]);

    clock.advance(1100);
    expect(updates.at(-1)).toBeCloseTo(lerp(0, 10, easeOutCubic(0.5)), 10);

    clock.advance(1200);
    expect(updates.at(-1)).toBe(10);
    expect(onDone).toHaveBeenCalledTimes(1);

    clock.advance(5000);
    expect(updates).toHaveLength(3);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('stops calling back once cancelled', () => {
    const clock = manualClock();
    const onUpdate = vi.fn();
    const cancel = tween({ from: 0, to: 10, durationMs: 200, clock, onUpdate });
    clock.advance(0);
    cancel();
    clock.advance(100);
    clock.advance(200);
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it('finishes on the first frame when the duration is zero', () => {
    const clock = manualClock();
    const onDone = vi.fn();
    const seen: number[] = [];
    tween({ from: 2, to: 8, durationMs: 0, clock, onUpdate: (value) => seen.push(value), onDone });
    clock.advance(50);
    expect(seen).toEqual([8]);
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});

describe('the benchmark axis', () => {
  it('starts on a whole ten, never below zero, and ends at the suites ceiling', () => {
    expect(niceAxis(48.5, 100)).toEqual({ min: 40, max: 100, step: AXIS_STEP });
    expect(niceAxis(3, 100).min).toBe(0);
    expect(niceAxis(92, 100)).toEqual({ min: 80, max: 100, step: AXIS_STEP });
  });

  it('maps scores onto the track and clamps whatever falls outside', () => {
    const axis = niceAxis(48.5, 100);
    expect(axisShare(40, axis)).toBe(0);
    expect(axisShare(100, axis)).toBe(1);
    expect(axisShare(70, axis)).toBeCloseTo(0.5, 10);
    expect(axisShare(30, axis)).toBe(0);
    expect(axisShare(130, axis)).toBe(1);
  });

  it('lists a tick on every step, both ends included', () => {
    expect(axisTicks(niceAxis(48.5, 100))).toEqual([40, 50, 60, 70, 80, 90, 100]);
  });
});

describe('durations are constants, not literals scattered through components', () => {
  it('pins the values the stylesheet repeats', () => {
    expect(REVEAL_MS).toBe(520);
    expect(COUNT_UP_MS).toBe(900);
  });
});
