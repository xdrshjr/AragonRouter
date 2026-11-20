import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as getProbes, POST as postProbe } from '@/app/api/admin/agent/probe/route';
import { queryAll, queryOne } from '@/lib/db';
import { FastBreaker, fastBreaker, resetFastBreakerForTests } from '@/lib/agent/fast/breaker';
import { resetLearnedTokenFieldsForTests } from '@/lib/agent/fast/payload';
import { AGENT_LIMITS } from '@/lib/agent/limits';
import { probeModel, isProbeRunning, type ProbeReport } from '@/lib/agent/probe/run';
import { PROBE_ENVELOPE, buildProbeBody } from '@/lib/agent/probe/shapes';
import { listProbeReports, saveProbeReport } from '@/lib/agent/probe/store';
import {
  classifyProbe,
  mergeRecommendations,
  type TargetRecommendation,
} from '@/lib/agent/probe/verdict';
import { updateProvider } from '@/lib/providers';
import {
  adminHeaders,
  createMemberUser,
  jsonRequest,
  memberHeaders,
  prepareTestEnv,
  readJson,
} from '../test-helpers';
import { makePool } from '../provider-credentials/fixtures';
import { errorResponse, jsonResponse, makeRoute, target } from '../relay-routing/fixtures';

const ANTHROPIC_OK = { content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 9, output_tokens: 1 } };
const REJECT = { type: 'error', error: { type: 'invalid_request_error', message: 'unexpected role order' } };

interface Sent {
  url: string;
  key: string | null;
  body: Record<string, unknown>;
  shape: 'tail' | 'system';
}

function shapeOf(body: Record<string, unknown>): 'tail' | 'system' {
  return JSON.stringify(body.messages).includes('<aragon_agent') ? 'tail' : 'system';
}

/** A fetch stub that answers per envelope shape and remembers what it was sent. */
function stub(answer: (sent: Sent) => Response): typeof fetch & { sent: Sent[] } {
  const sent: Sent[] = [];
  const impl = (async (url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const entry: Sent = {
      url: String(url),
      key: headers.get('x-api-key') ?? headers.get('authorization'),
      body,
      shape: shapeOf(body),
    };
    sent.push(entry);
    return answer(entry);
  }) as typeof fetch & { sent: Sent[] };
  impl.sent = sent;
  return impl;
}

beforeEach(() => {
  prepareTestEnv();
  resetFastBreakerForTests(new FastBreaker());
  resetLearnedTokenFieldsForTests();
});

describe('classifyProbe and the merge rules (AC-68)', () => {
  it('accepts 2xx, rejects only 400/422 that are not field or model complaints', () => {
    expect(classifyProbe(200, '')).toBe('accepted');
    expect(classifyProbe(400, 'messages: roles must alternate')).toBe('rejected');
    expect(classifyProbe(422, 'unprocessable')).toBe('rejected');
    expect(classifyProbe(400, 'Unsupported parameter: max_tokens, use max_completion_tokens')).toBe('inconclusive');
    expect(classifyProbe(400, 'The model `x` does not exist')).toBe('inconclusive');
    for (const status of [401, 403, 404, 408, 413, 429, 500, 503]) {
      expect(classifyProbe(status, 'whatever')).toBe('inconclusive');
    }
    expect(classifyProbe(null, '')).toBe('inconclusive');
  });

  it('merges per-target conclusions without guessing on mixed answers', () => {
    const merge = (list: TargetRecommendation[]) => mergeRecommendations(list);
    expect(merge([])).toBeNull();
    expect(merge(['tail', 'none'])).toBe('none');
    expect(merge(['tail', null])).toBeNull();
    expect(merge(['tail', 'tail'])).toBe('tail');
    expect(merge(['system', 'system'])).toBe('system');
    expect(merge(['tail', 'system'])).toBeNull();
  });

  it('builds the tail shape with the envelope after the tool result, and the system shape without', () => {
    const tail = buildProbeBody('anthropic', 'tail_after_tool', 'm');
    const messages = tail.messages as { role: string; content: { type: string; text?: string }[] }[];
    const last = messages[messages.length - 1];
    expect(last?.content.map((block) => block.type)).toEqual(['tool_result', 'text']);
    expect(last?.content[1]?.text).toBe(PROBE_ENVELOPE);
    expect(tail.tools).toBeDefined();
    const system = buildProbeBody('anthropic', 'system', 'm');
    expect(JSON.stringify(system.messages)).not.toContain('<aragon_agent');
    expect((system.system as { text: string }[]).at(-1)?.text).toBe(PROBE_ENVELOPE);
    const openai = buildProbeBody('openai', 'tail_after_tool', 'm', 'max_completion_tokens');
    expect(openai.max_completion_tokens).toBe(16);
    expect((openai.messages as { role: string }[]).map((m) => m.role)).toEqual([
      'user', 'assistant', 'tool', 'user',
    ]);
  });
});

describe('probeModel verdicts (AC-68)', () => {
  it('recommends system when tail is refused with a 400 and system is accepted', async () => {
    const pool = makePool({ keyCount: 1 });
    const fetchImpl = stub((sent) =>
      sent.shape === 'tail' ? errorResponse(REJECT, 400) : jsonResponse(ANTHROPIC_OK),
    );
    const report = await probeModel('claude-x', { fetchImpl });
    expect(report.recommendation).toBe('system');
    const [first] = report.targets;
    expect(first?.shapes.tail_after_tool.verdict).toBe('rejected');
    expect(first?.shapes.tail_after_tool.excerpt).toContain('invalid_request_error');
    expect(first?.shapes.system?.verdict).toBe('accepted');
    expect(fetchImpl.sent.map((entry) => entry.shape)).toEqual(['tail', 'system']);
    expect(fetchImpl.sent[0]?.key).toBe(pool.keys[0]);
  });

  it('recommends tail after one request when tail is accepted', async () => {
    makePool({ keyCount: 1 });
    const fetchImpl = stub(() => jsonResponse(ANTHROPIC_OK));
    const report = await probeModel('claude-x', { fetchImpl });
    expect(report.recommendation).toBe('tail');
    expect(fetchImpl.sent).toHaveLength(1);
    expect(report.targets[0]?.shapes.system).toBeNull();
  });

  it('says none when both shapes are refused, with a bounded excerpt', async () => {
    makePool({ keyCount: 1 });
    const long = { error: { message: 'x'.repeat(900) } };
    const carriesEnvelope = (sent: Sent): boolean => JSON.stringify(sent.body).includes('<aragon_agent');
    const fetchImpl = stub((sent) =>
      carriesEnvelope(sent) ? errorResponse(long, 400) : jsonResponse(ANTHROPIC_OK));
    const report = await probeModel('claude-x', { fetchImpl });
    expect(report.recommendation).toBe('none');
    expect(report.targets[0]?.control?.verdict).toBe('accepted');
    expect(fetchImpl.sent).toHaveLength(3);
    expect(report.targets[0]?.shapes.system?.excerpt.length).toBeLessThanOrEqual(200);
  });

  it('gives no recommendation when even the envelope-free history is refused', async () => {
    makePool({ keyCount: 1 });
    const fetchImpl = stub(() => errorResponse({ error: { message: 'tools unsupported' } }, 400));
    const report = await probeModel('claude-x', { fetchImpl });
    expect(report.targets[0]?.control?.verdict).toBe('rejected');
    expect(report.recommendation).toBeNull();
  });

  it('gives no recommendation and does not probe system when the upstream throttles', async () => {
    makePool({ keyCount: 1 });
    const fetchImpl = stub(() => errorResponse({ error: { message: 'slow down' } }, 429));
    const report = await probeModel('claude-x', { fetchImpl });
    expect(report.recommendation).toBeNull();
    expect(report.targets[0]?.shapes.tail_after_tool.verdict).toBe('inconclusive');
    expect(fetchImpl.sent).toHaveLength(1);
  });

  it('retries once with the other token field on an OpenAI upstream and then accepts', async () => {
    makePool({ keyCount: 1, protocol: 'openai', baseUrl: 'https://oa.test/v1' });
    const answers = [
      errorResponse({ error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens'." } }, 400),
      jsonResponse({ choices: [{ message: { content: 'OK' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }),
    ];
    const fetchImpl = stub(() => answers.shift() ?? errorResponse({}, 500));
    const report = await probeModel('gpt-x', { fetchImpl });
    expect(report.recommendation).toBe('tail');
    expect(fetchImpl.sent[1]?.body.max_completion_tokens).toBe(16);
  });
});

describe('probe targets follow real routing (RV2-1, AC-68)', () => {
  it('probes the enabled provider and ignores a disabled one, whatever the catalog says', async () => {
    const disabled = makePool({ keyCount: 1, name: 'listed-in-catalog', baseUrl: 'https://a.test' });
    updateProvider(disabled.provider.id, { enabled: false });
    makePool({ keyCount: 1, name: 'actually-serving', baseUrl: 'https://b.test' });
    const fetchImpl = stub(() => jsonResponse(ANTHROPIC_OK));
    const report = await probeModel('claude-x', { fetchImpl });
    expect(report.targets.map((item) => item.label)).toEqual(['actually-serving']);
    expect(fetchImpl.sent.every((entry) => entry.url.startsWith('https://b.test'))).toBe(true);
  });

  it('probes only the provider plain traffic reaches and counts the rest as left out', async () => {
    for (let index = 0; index < 6; index += 1) {
      makePool({ keyCount: 1, name: `p${index}`, baseUrl: `https://p${index}.test` });
    }
    const fetchImpl = stub(() => jsonResponse(ANTHROPIC_OK));
    const report = await probeModel('claude-x', { fetchImpl });
    // pickPoolProvider takes the oldest usable provider per protocol, so p1..p5 get no traffic.
    expect(report.targets.map((item) => item.label)).toEqual(['p0']);
    expect(report.skipped).toBe(5);
    expect(report.targets.length).toBeLessThanOrEqual(AGENT_LIMITS.probeMaxProviders);
  });

  it('probes a route through its first usable target only, labelled with the route', async () => {
    const first = makePool({ keyCount: 1, name: 'first', baseUrl: 'https://first.test' });
    const second = makePool({ keyCount: 1, name: 'second', baseUrl: 'https://second.test' });
    makeRoute({
      publicModelId: 'my-route',
      maxAttempts: 2,
      targets: [target(first.provider, 'up-a'), target(second.provider, 'up-b')],
    });
    const fetchImpl = stub(() => jsonResponse(ANTHROPIC_OK));
    const report = await probeModel('my-route', { fetchImpl });
    expect(report.targets).toHaveLength(1);
    expect(report.targets[0]?.label).toContain('my-route');
    expect(fetchImpl.sent).toHaveLength(1);
    expect(fetchImpl.sent[0]?.body.model).toBe('up-a');
  });

  it('refuses with AGENT_UNPROBEABLE and sends nothing when no upstream exists', async () => {
    const fetchImpl = stub(() => jsonResponse(ANTHROPIC_OK));
    await expect(probeModel('claude-x', { fetchImpl })).rejects.toMatchObject({
      code: 'AGENT_UNPROBEABLE',
      status: 422,
    });
    expect(fetchImpl.sent).toHaveLength(0);
  });
});

describe('probe path properties (AC-68)', () => {
  it('goes through the credential pool (its health is updated) and leaves the breaker alone', async () => {
    const pool = makePool({ keyCount: 1 });
    const before = fastBreaker().snapshot({ maxConsecutiveFailures: 5, cooldownSec: 300 });
    await probeModel('claude-x', { fetchImpl: stub(() => jsonResponse(ANTHROPIC_OK)) });
    const used = queryOne<{ success_count: number }>(
      'SELECT success_count FROM provider_credentials WHERE provider_id = ?',
      [pool.provider.id],
    );
    expect(Number(used?.success_count)).toBeGreaterThanOrEqual(1);
    await probeModel('claude-x', { fetchImpl: stub(() => errorResponse(REJECT, 400)) });
    expect(fastBreaker().snapshot({ maxConsecutiveFailures: 5, cooldownSec: 300 })).toEqual(before);
  });

  it('keeps upstream keys out of the report even when the upstream echoes them', async () => {
    const pool = makePool({ keyCount: 1 });
    const echo = stub(() => errorResponse({ error: { message: `bad key ${pool.keys[0]}` } }, 400));
    const report = await probeModel('claude-x', { fetchImpl: echo });
    expect(JSON.stringify(report)).not.toContain(pool.keys[0] as string);
  });

  it('allows one probe at a time and frees the slot afterwards', async () => {
    makePool({ keyCount: 1 });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = (async () => {
      await gate;
      return jsonResponse(ANTHROPIC_OK);
    }) as unknown as typeof fetch;
    const running = probeModel('claude-x', { fetchImpl: slow });
    expect(isProbeRunning()).toBe(true);
    const second = await postProbe(
      jsonRequest('http://localhost/api/admin/agent/probe', {
        headers: adminHeaders(),
        body: { modelId: 'claude-x' },
      }),
    );
    expect(second.status).toBe(409);
    expect((await readJson<{ error: { code: string } }>(second)).error.code).toBe('AGENT_BUSY');
    release();
    await running;
    expect(isProbeRunning()).toBe(false);
  });
});

function report(index: number, at: number): ProbeReport {
  return { modelId: `m-${index}`, at, targets: [], skipped: 0, recommendation: null };
}

describe('probe results store and route (AC-68)', () => {
  it('keeps the latest report per model and at most 200, dropping the oldest', () => {
    for (let index = 0; index < 205; index += 1) saveProbeReport(report(index, 1000 + index));
    const stored = listProbeReports();
    expect(stored).toHaveLength(AGENT_LIMITS.probeResultCap);
    expect(stored.some((item) => item.modelId === 'm-0')).toBe(false);
    expect(stored[0]?.modelId).toBe('m-204');
    saveProbeReport(report(204, 9999));
    expect(listProbeReports().filter((item) => item.modelId === 'm-204')).toHaveLength(1);
    expect(listProbeReports()[0]?.at).toBe(9999);
  });

  it('POST stores the report and audits the probe without any body text; GET lists it', async () => {
    makePool({ keyCount: 1 });
    vi.stubGlobal('fetch', stub(() => jsonResponse(ANTHROPIC_OK)));
    try {
      const headers = adminHeaders();
      const posted = await postProbe(
        jsonRequest('http://localhost/api/admin/agent/probe', { headers, body: { modelId: 'claude-x' } }),
      );
      expect(posted.status).toBe(200);
      const payload = await readJson<{ data: { report: ProbeReport } }>(posted);
      expect(payload.data.report.recommendation).toBe('tail');
      const audit = queryAll<{ action: string; detail: string }>(
        "SELECT action, detail FROM agent_audit WHERE action = 'probe'",
      );
      expect(audit).toHaveLength(1);
      expect(audit[0]?.detail).toBe('claude-x: tail');
      const listed = await getProbes(
        jsonRequest('http://localhost/api/admin/agent/probe', { method: 'GET', headers }),
      );
      const data = await readJson<{ data: { results: ProbeReport[]; watch: unknown[] } }>(listed);
      expect(data.data.results.map((item) => item.modelId)).toEqual(['claude-x']);
      expect(Array.isArray(data.data.watch)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects a bad body with 400 and members with 403', async () => {
    const bad = await postProbe(
      jsonRequest('http://localhost/api/admin/agent/probe', { headers: adminHeaders(), body: { modelId: '' } }),
    );
    expect(bad.status).toBe(400);
    const member = createMemberUser();
    const denied = await postProbe(
      jsonRequest('http://localhost/api/admin/agent/probe', {
        headers: memberHeaders(member),
        body: { modelId: 'claude-x' },
      }),
    );
    expect(denied.status).toBe(403);
  });
});
