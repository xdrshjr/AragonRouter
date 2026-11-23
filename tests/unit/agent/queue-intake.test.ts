import { describe, expect, it } from 'vitest';
import { AgentJobQueue, type AgentJob, type JobDropReason } from '@/lib/agent/queue';

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('AgentJobQueue and the intake kind (AC-CA2-29)', () => {
  it('drops an intake job that waited longer than staleMs, reports it and never runs it', async () => {
    const gate = deferred();
    let now = 1_000;
    const queue = new AgentJobQueue({ concurrency: 1, staleMs: 1_000, clock: () => now });
    const drops: JobDropReason[] = [];
    const ran: string[] = [];
    const job = (name: string, kind: AgentJob['kind']): AgentJob => ({
      kind,
      userId: 'u',
      run: async () => {
        ran.push(name);
        if (name === 'head') await gate.promise;
      },
      onDrop: (reason) => drops.push(reason),
    });
    expect(queue.enqueue(job('head', 'intake'))).toBe(true);
    expect(queue.enqueue(job('waiting', 'intake'))).toBe(true);
    now += 1_001;
    gate.release();
    await queue.idle();
    expect(ran).toEqual(['head']);
    expect(drops).toEqual(['stale']);
  });

  it('keeps a fresh intake job and still runs a stale learn job (learn never expires)', async () => {
    const gate = deferred();
    let now = 0;
    const queue = new AgentJobQueue({ concurrency: 1, staleMs: 1_000, clock: () => now });
    const ran: string[] = [];
    const drops: string[] = [];
    const add = (name: string, kind: AgentJob['kind'], at: number) =>
      queue.enqueue({
        kind, userId: 'u', enqueuedAt: at,
        run: async () => { ran.push(name); if (name === 'head') await gate.promise; },
        onDrop: (reason) => drops.push(`${name}:${reason}`),
      });
    add('head', 'reflection', 0);
    add('old-learn', 'learn', 0);
    add('fresh-intake', 'intake', 1_900);
    now = 2_000;
    gate.release();
    await queue.idle();
    expect(ran).toEqual(['head', 'old-learn', 'fresh-intake']);
    expect(drops).toEqual([]);
  });

  it('answers false at capacity 0 so the caller can refund at once, and never calls onDrop', () => {
    const queue = new AgentJobQueue({ capacity: 0 });
    let dropped = 0;
    const accepted = queue.enqueue({ kind: 'intake', userId: 'u', run: async () => undefined, onDrop: () => { dropped += 1; } });
    expect(accepted).toBe(false);
    expect(dropped).toBe(0);
    expect(queue.depth).toBe(0);
  });

  it('evicts the oldest intake job like a reflection job when the queue is full', async () => {
    const gate = deferred();
    const queue = new AgentJobQueue({ concurrency: 1, capacity: 2 });
    const dropped: string[] = [];
    const add = (name: string, kind: AgentJob['kind']) =>
      queue.enqueue({
        kind, userId: 'u',
        run: async () => { await gate.promise; },
        onDrop: (reason) => dropped.push(`${name}:${reason}`),
      });
    add('running', 'intake');
    add('i1', 'intake');
    add('i2', 'intake');
    add('i3', 'intake');
    expect(dropped).toEqual(['i1:queue_full']);
    gate.release();
    await queue.idle();
  });
});
