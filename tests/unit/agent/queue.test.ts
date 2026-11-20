import { describe, expect, it, vi } from 'vitest';
import { AgentJobQueue } from '@/lib/agent/queue';

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('AgentJobQueue (AC-46)', () => {
  it('never runs more jobs than the concurrency', async () => {
    const queue = new AgentJobQueue({ concurrency: 2 });
    let running = 0;
    let peak = 0;
    for (let i = 0; i < 8; i += 1) {
      queue.enqueue({
        kind: 'reflection',
        userId: 'u',
        run: async () => {
          running += 1;
          peak = Math.max(peak, running);
          await new Promise((r) => setTimeout(r, 5));
          running -= 1;
        },
      });
    }
    await queue.idle();
    expect(peak).toBe(2);
  });

  it('drops the oldest learn job first, then the oldest reflection, when full', async () => {
    const gate = deferred();
    const queue = new AgentJobQueue({ concurrency: 1, capacity: 3 });
    const dropped: string[] = [];
    const job = (name: string, kind: 'learn' | 'reflection') => ({
      kind,
      userId: 'u',
      run: async () => {
        await gate.promise;
      },
      onDrop: (reason: string) => dropped.push(`${name}:${reason}`),
    });
    queue.enqueue(job('running', 'reflection'));
    queue.enqueue(job('r1', 'reflection'));
    queue.enqueue(job('l1', 'learn'));
    queue.enqueue(job('r2', 'reflection'));
    queue.enqueue(job('r3', 'reflection'));
    queue.enqueue(job('r4', 'reflection'));
    queue.enqueue(job('r5', 'reflection'));
    expect(dropped).toEqual(['l1:queue_full', 'r1:queue_full', 'r2:queue_full']);
    expect(queue.depth).toBe(3);
    gate.release();
    await queue.idle();
  });

  it('swallows job errors and keeps going', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const queue = new AgentJobQueue({ concurrency: 1 });
    const done = vi.fn();
    queue.enqueue({
      kind: 'learn',
      userId: 'u',
      run: async () => {
        throw new Error('boom');
      },
    });
    queue.enqueue({
      kind: 'learn',
      userId: 'u',
      run: async () => {
        done();
      },
    });
    await queue.idle();
    expect(done).toHaveBeenCalledOnce();
    expect(spy).toHaveBeenCalled();
  });

  it('abandons a review that waited longer than the stale window but not a learn job', async () => {
    let now = 0;
    const gate = deferred();
    const queue = new AgentJobQueue({ concurrency: 1, staleMs: 30_000, clock: () => now });
    const dropped: string[] = [];
    const ran: string[] = [];
    queue.enqueue({
      kind: 'learn',
      userId: 'u',
      run: async () => {
        await gate.promise;
      },
    });
    queue.enqueue({
      kind: 'reflection',
      userId: 'u',
      run: async () => {
        ran.push('r');
      },
      onDrop: (reason) => dropped.push(reason),
    });
    queue.enqueue({
      kind: 'learn',
      userId: 'u',
      run: async () => {
        ran.push('l');
      },
    });
    now = 31_000;
    gate.release();
    await queue.idle();
    expect(dropped).toEqual(['stale']);
    expect(ran).toEqual(['l']);
  });

  it('frees the slot of a job that exceeds the job timeout', async () => {
    const queue = new AgentJobQueue({ concurrency: 1, jobTimeoutMs: 20 });
    const ran = vi.fn();
    queue.enqueue({ kind: 'learn', userId: 'u', run: () => new Promise(() => undefined) });
    queue.enqueue({
      kind: 'learn',
      userId: 'u',
      run: async () => {
        ran();
      },
    });
    await queue.idle();
    expect(ran).toHaveBeenCalledOnce();
  });
});
