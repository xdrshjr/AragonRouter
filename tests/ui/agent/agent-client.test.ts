/**
 * The member client against a scripted `fetch`: URL, method and body of every call, the
 * envelope handling, the download path and the 401 policy.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createAgentMemory,
  deleteAgentGene,
  eraseAgentData,
  exportAgentData,
  exportAgentMemories,
  getAgentInbox,
  getAgentPrefs,
  importAgentMemories,
  listAgentGenes,
  listAgentRuns,
  patchAgentPrefs,
  previewAgentInjection,
  resolveInboxItem,
  restoreGeneRevision,
  setAgentGeneStatus,
  updateAgentGene,
} from '@/components/console/api';
import { resetSessionExpiredListeners, subscribeSessionExpired } from '@/components/console/session-expiry';

interface Call {
  url: string;
  method: string;
  body: unknown;
}

let calls: Call[] = [];
let respond: (call: Call) => Response;

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  calls = [];
  respond = () => json({ data: {} });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const call: Call = {
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      return respond(call);
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSessionExpiredListeners();
});

describe('reads', () => {
  it('lists genes with the filters in the query string and trims blanks', async () => {
    respond = () => json({ data: [{ id: 'gn_1', name: 'n' }], nextCursor: 'c2' });
    const page = await listAgentGenes({ status: 'candidate', type: '', q: ' pnpm ', limit: 500 });
    expect(calls[0]?.url).toBe('/api/me/agent/genes?status=candidate&q=pnpm&limit=100');
    expect(page.nextCursor).toBe('c2');
    expect(page.data[0]?.id).toBe('gn_1');
  });

  it('reads prefs, inbox and runs through their normalisers', async () => {
    respond = (call) => {
      if (call.url.includes('/prefs')) return json({ data: { onboarded: true } });
      if (call.url.includes('/inbox')) return json({ data: { items: [], total: 0 } });
      return json({ data: [{ id: 'r1', kind: 'learn', status: 'ok', at: 1 }], nextCursor: null });
    };
    expect((await getAgentPrefs()).onboarded).toBe(true);
    expect((await getAgentInbox(20)).total).toBe(0);
    expect(calls[1]?.url).toBe('/api/me/agent/inbox?limit=20');
    const runs = await listAgentRuns({ kind: 'learn', status: '' });
    expect(calls[2]?.url).toBe('/api/me/agent/runs?kind=learn');
    expect(runs.data[0]?.kind).toBe('learn');
  });
});

describe('writes', () => {
  it('patches prefs with exactly the given fields', async () => {
    respond = () => json({ data: { enabled: false } });
    await patchAgentPrefs({ enabled: false });
    expect(calls[0]).toMatchObject({ url: '/api/me/agent/prefs', method: 'PATCH', body: { enabled: false } });
  });

  it('updates a gene with the expected revision', async () => {
    respond = () => json({ data: { id: 'gn_1', revision: 4 } });
    await updateAgentGene('gn_1', { name: 'New name', expectedRevision: 3 });
    expect(calls[0]).toMatchObject({
      url: '/api/me/agent/genes/gn_1',
      method: 'PATCH',
      body: { name: 'New name', expectedRevision: 3 },
    });
  });

  it('sends the status, the revision restore and the confirmed delete', async () => {
    respond = () => json({ data: { id: 'gn_1' } });
    await setAgentGeneStatus('gn_1', 'archived');
    await restoreGeneRevision('gn_1', 2);
    respond = () => new Response(null, { status: 204 });
    await deleteAgentGene('gn_1');
    expect(calls.map((call) => [call.method, call.url, call.body])).toEqual([
      ['POST', '/api/me/agent/genes/gn_1/status', { to: 'archived' }],
      ['POST', '/api/me/agent/genes/gn_1/revisions', { revision: 2 }],
      ['DELETE', '/api/me/agent/genes/gn_1', { confirm: true }],
    ]);
  });

  it('resolves an inbox item, sending edits only with an accept', async () => {
    respond = () => new Response(null, { status: 204 });
    await resolveInboxItem('memory', 'mem_1', 'accept', { title: 'T', body: 'B' });
    await resolveInboxItem('gene', 'gn_1', 'reject', { name: 'ignored' });
    expect(calls[0]?.body).toEqual({ action: 'accept', edits: { title: 'T', body: 'B' } });
    expect(calls[1]?.body).toEqual({ action: 'reject' });
    expect(calls[1]?.url).toBe('/api/me/agent/inbox/gene/gn_1');
  });

  it('creates and imports memories and previews a message', async () => {
    respond = (call) =>
      call.url.endsWith('/import')
        ? json({ data: { created: 1, skipped: 0, errors: [] } })
        : call.url.endsWith('/preview')
          ? json({ data: { block: null } })
          : json({ data: { id: 'mem_1', title: 't', body: 'b' } });
    await createAgentMemory({ title: 't', body: 'b', load: 'auto' });
    expect((await importAgentMemories('markdown', '## a')).created).toBe(1);
    await previewAgentInjection({ model: 'm', message: 'hi' });
    expect(calls.map((call) => call.url)).toEqual([
      '/api/me/agent/memories',
      '/api/me/agent/memories/import',
      '/api/me/agent/preview',
    ]);
    expect(calls[1]?.body).toEqual({ format: 'markdown', content: '## a' });
  });

  it('erases with the confirm flag and the chosen scope', async () => {
    respond = () => new Response(null, { status: 204 });
    await eraseAgentData('memories');
    expect(calls[0]).toMatchObject({ method: 'DELETE', url: '/api/me/agent/data', body: { confirm: true, scope: 'memories' } });
  });
});

describe('downloads', () => {
  it('returns the blob and the server suggested file name', async () => {
    respond = () =>
      new Response('# notes', {
        status: 200,
        headers: { 'content-disposition': 'attachment; filename="memories.md"', 'content-type': 'text/markdown' },
      });
    const file = await exportAgentMemories('markdown');
    expect(calls[0]?.url).toBe('/api/me/agent/memories/export?format=markdown');
    expect(file.filename).toBe('memories.md');
    expect(await file.blob.text()).toBe('# notes');
    await exportAgentData();
    expect(calls[1]?.url).toBe('/api/me/agent/data');
  });

  it('turns a failed download into a typed error with its code', async () => {
    respond = () => json({ error: { message: 'no', code: 'AGENT_NOT_FOUND' } }, 404);
    await expect(exportAgentData()).rejects.toMatchObject({ status: 404, code: 'AGENT_NOT_FOUND' });
  });
});

describe('errors and sessions', () => {
  it('keeps the stable code of a failure envelope', async () => {
    respond = () => json({ error: { message: 'x', code: 'AGENT_CONFLICT' } }, 409);
    const failure = await updateAgentGene('gn_1', { name: 'n' }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).code).toBe('AGENT_CONFLICT');
  });

  it('raises the session-expired signal on a 401', async () => {
    const seen = vi.fn();
    subscribeSessionExpired(seen);
    respond = () => json({ error: { message: 'unauthorized' } }, 401);
    await expect(getAgentPrefs()).rejects.toMatchObject({ status: 401 });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('rejects an answer that is not an envelope as a protocol fault', async () => {
    respond = () => json({ nope: true });
    await expect(getAgentPrefs()).rejects.toMatchObject({ kind: 'protocol' });
  });
});
