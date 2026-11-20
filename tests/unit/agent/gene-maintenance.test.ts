import { beforeEach, describe, expect, it } from 'vitest';
import { execute, queryAll } from '@/lib/db';
import { createGene, getGene, listGenes, setGeneStatus } from '@/lib/agent/gene/repository';
import { applyGeneFeedback } from '@/lib/agent/gene/feedback';
import { runGeneMaintenance } from '@/lib/agent/gene/maintenance';
import { createMemory, setMemoryStatus } from '@/lib/agent/memory/repository';
import { CTX, GENE_INPUT, setupStore } from './helpers/store';

let a = '';
const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const CFG = { perUserCap: 300, staleDays: 90 };

beforeEach(() => {
  a = setupStore().a;
});

const TOPICS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel'];
let topicIndex = 0;

/** A gene whose text shares no words with the others, so the duplicate merge leaves it alone. */
function gene(name: string, over: Record<string, unknown> = {}, now = NOW - 1000) {
  const topic = TOPICS[topicIndex++ % TOPICS.length];
  return createGene(
    a,
    { type: 'knowledge', name: `${name} ${topic}`, trigger: `${topic} situation`, body: `${topic} ${topic} guidance only`, ...over },
    { ...CTX, now },
  );
}

describe('probation (AC-34)', () => {
  it('archives an auto-published gene judged misleading twice, with a maintenance run row', () => {
    const g = createGene(a, GENE_INPUT, { ...CTX, actor: 'learner', probationUntil: NOW + DAY, now: NOW - 1000 });
    applyGeneFeedback(a, g.id, 'misleading', NOW - 500);
    execute('UPDATE agent_genes SET misleading_count = 2 WHERE id = ?', [g.id]);
    const result = runGeneMaintenance(NOW, CFG);
    expect(result.probationArchived).toBe(1);
    expect(getGene(a, g.id)?.status).toBe('archived');
    const runs = queryAll<{ reason: string; kind: string }>("SELECT reason, kind FROM agent_runs WHERE user_id = ?", [a]);
    expect(runs).toContainEqual({ reason: 'probation_archived', kind: 'maintenance' });
    expect(setGeneStatus(a, g.id, 'published', { actor: 'user' }).status).toBe('published');
  });

  it('settles an expired probation and leaves human genes alone', () => {
    const g = createGene(a, GENE_INPUT, { ...CTX, actor: 'learner', probationUntil: NOW - 1, now: NOW - DAY });
    runGeneMaintenance(NOW, CFG);
    expect(getGene(a, g.id)?.probationUntil).toBeNull();
    const human = gene('Human gene');
    execute('UPDATE agent_genes SET misleading_count = 5 WHERE id = ?', [human.id]);
    runGeneMaintenance(NOW, CFG);
    expect(getGene(a, human.id)?.status).toBe('published');
  });
});

describe('maintenance beat (AC-35)', () => {
  it('merges near-duplicates, summing counters into the newer gene', () => {
    const older = createGene(a, { ...GENE_INPUT, name: 'Commit style old', trigger: 'commit messages one' }, { ...CTX, now: NOW - 5000 });
    const newer = createGene(a, { ...GENE_INPUT, name: 'Commit style old', trigger: 'commit messages two' }, { ...CTX, now: NOW - 1000 });
    execute('UPDATE agent_genes SET helped_count = 3 WHERE id = ?', [older.id]);
    const result = runGeneMaintenance(NOW, CFG);
    expect(result.merged).toBe(1);
    expect(getGene(a, older.id)?.status).toBe('archived');
    expect(getGene(a, newer.id)?.stats.helped).toBe(3);
  });

  it('archives the weakest unpinned genes beyond the cap but never a pinned one', () => {
    const pinned = gene('Pinned weak gene', { pinned: true });
    for (let i = 0; i < 3; i += 1) gene(`Capped gene ${i}`);
    const result = runGeneMaintenance(NOW, { perUserCap: 2, staleDays: 90 });
    expect(result.capped).toBe(2);
    expect(getGene(a, pinned.id)?.status).toBe('published');
    expect(listGenes(a, { status: 'published' }).rows).toHaveLength(2);
  });

  it('archives stale, unpraised, unpinned genes only', () => {
    const old = gene('Old gene', {}, NOW - 100 * DAY);
    const praised = gene('Praised gene', {}, NOW - 100 * DAY);
    const pin = gene('Pinned old gene', { pinned: true }, NOW - 100 * DAY);
    execute('UPDATE agent_genes SET helped_count = 1 WHERE id = ?', [praised.id]);
    const result = runGeneMaintenance(NOW, CFG);
    expect(result.stale).toBe(1);
    expect(getGene(a, old.id)?.status).toBe('archived');
    expect(getGene(a, praised.id)?.status).toBe('published');
    expect(getGene(a, pin.id)?.status).toBe('published');
  });

  it('purges gene and memory tombstones after 30 days', () => {
    const c = createGene(a, GENE_INPUT, { ...CTX, status: 'candidate', actor: 'learner', now: NOW - 40 * DAY });
    setGeneStatus(a, c.id, 'rejected', { actor: 'user', now: NOW - 40 * DAY });
    const m = createMemory(a, { title: 'Gone', body: 'gone' }, { perUserCap: 5, status: 'pending', now: NOW - 40 * DAY });
    setMemoryStatus(a, m.id, 'rejected', { now: NOW - 40 * DAY });
    expect(runGeneMaintenance(NOW, CFG).tombstonesPurged).toBe(2);
    expect(getGene(a, c.id)).toBeNull();
  });

  it('moves a key-scoped gene of a long-revoked key to the user scope as a candidate', () => {
    execute("INSERT INTO api_keys (id, name, key_prefix, key_hash, owner_user_id, created_at, revoked_at) VALUES ('kr', 'old', 'ar-x', 'h1', ?, 1, ?)", [a, NOW - 40 * DAY]);
    execute("INSERT INTO api_keys (id, name, key_prefix, key_hash, owner_user_id, created_at, revoked_at) VALUES ('kl', 'live', 'ar-y', 'h2', ?, 1, NULL)", [a]);
    const revoked = gene('Revoked key gene', { scope: { kind: 'key', keyId: 'kr' } });
    const live = gene('Live key gene', { scope: { kind: 'key', keyId: 'kl' } });
    const result = runGeneMaintenance(NOW, CFG);
    expect(result.rekeyed).toBe(1);
    expect(getGene(a, revoked.id)).toMatchObject({ scopeKind: 'user', scopeKey: null, status: 'candidate' });
    expect(getGene(a, live.id)).toMatchObject({ scopeKind: 'key', status: 'published' });
  });

  it('is idempotent and bounded to a single pass', () => {
    gene('Stable gene');
    const first = runGeneMaintenance(NOW, CFG);
    const second = runGeneMaintenance(NOW, CFG);
    expect(Object.values(first).every((n) => n === 0)).toBe(true);
    expect(second).toEqual(first);
  });
});
