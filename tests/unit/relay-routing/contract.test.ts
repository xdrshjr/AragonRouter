import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as proxy from '@/lib/proxy';
import * as upstream from '@/lib/upstream';
import * as logs from '@/lib/logs';
import type { RelayLogDraft, RelayResult, UsageSnapshot } from '@/lib/proxy';
import type { RequestLogInput, RequestLogRouteFields } from '@/lib/logs';

/**
 * C-ROUTE-RELAY / C-RELAY-LOG contract surface.
 *
 * Three things this work package is consumed by - the proxy entry points, the log
 * reader and the console - all import from these two modules, so a renamed or dropped
 * export fails here instead of somewhere in production. The file-size assertions are the
 * project's clean-code thresholds applied to the files this work package grew.
 */

const PROJECT_ROOT = join(__dirname, '..', '..', '..');

function lineCount(relativePath: string): number {
  const text = readFileSync(join(PROJECT_ROOT, relativePath), 'utf8').replace(/\r?\n$/, '');
  return text.split(/\r?\n/).length;
}

describe('relay-routing: exported surface', () => {
  it('keeps the relay entry point and its documented helpers', () => {
    expect(typeof proxy.relay).toBe('function');
    expect(typeof proxy.applySseData).toBe('function');
    expect(typeof proxy.parseUsageFromJson).toBe('function');
    expect(typeof proxy.hasNullBodyStatus).toBe('function');
    expect(typeof proxy.isRelayableStatus).toBe('function');
    expect(proxy.RESPONSE_STATUS_MIN).toBe(200);
    expect(proxy.RESPONSE_STATUS_MAX).toBe(599);
  });

  it('exposes the route shaping helpers on the upstream module', () => {
    expect(typeof upstream.rewriteRequestBody).toBe('function');
    expect(typeof upstream.rewriteModelInJsonText).toBe('function');
    expect(typeof upstream.rewriteModelInSseLine).toBe('function');
    expect(typeof upstream.createSseModelRewriter).toBe('function');
    expect(typeof upstream.classifyUpstreamStatus).toBe('function');
    expect(upstream.classifyUpstreamStatus(200)).toBe('success');
    expect(upstream.classifyUpstreamStatus(429)).toBe('retry');
    expect(upstream.classifyUpstreamStatus(400)).toBe('final');
  });
});

describe('relay-routing: declared shapes', () => {
  it('carries the four routing fields on the relay draft', () => {
    const draft: RelayLogDraft = {
      protocol: 'anthropic',
      path: '/v1/messages',
      model: 'pool',
      upstream: 'provider',
      status: 200,
      latencyMs: 1,
      inputTokens: null,
      outputTokens: null,
      apiKeyId: null,
      error: null,
      stream: false,
      routeId: 'route-1',
      routeModel: 'pool',
      upstreamModel: 'claude-3',
      attempts: 2,
    };
    const result: RelayResult = { response: new Response(null), log: draft, provider: null };
    expect(result.log.routeId).toBe('route-1');
    expect(result.log.attempts).toBe(2);
    expect(result.provider).toBeNull();
  });

  it('accepts the four routing fields as optional request-log input', () => {
    const plain: RequestLogInput = {
      protocol: 'anthropic',
      path: '/v1/messages',
      status: 200,
      latencyMs: 1,
    };
    const routed: RequestLogInput = {
      ...plain,
      routeId: 'route-1',
      routeModel: 'pool',
      upstreamModel: 'claude-3',
      attempts: 3,
    };
    const routeFields: RequestLogRouteFields = {
      routeId: 'route-1',
      routeModel: 'pool',
      upstreamModel: 'claude-3',
      attempts: 3,
    };
    expect(plain.routeId).toBeUndefined();
    expect(routed.attempts).toBe(3);
    expect(routeFields.attempts).toBe(3);
  });

  it('keeps the usage snapshot shape the streaming path fills in', () => {
    const snapshot: UsageSnapshot = { inputTokens: 0, outputTokens: 0, model: null };
    proxy.applySseData('anthropic', '{"message":{"model":"claude-3","usage":{"input_tokens":4}}}', snapshot);
    expect(snapshot).toEqual({ inputTokens: 4, outputTokens: 0, model: 'claude-3' });
    expect(proxy.parseUsageFromJson('openai', '{"model":"gpt","usage":{"prompt_tokens":2}}')).toEqual({
      inputTokens: 2,
      outputTokens: 0,
      model: 'gpt',
    });
  });
});

describe('relay-routing: file budgets (clean-code thresholds)', () => {
  it.each(['src/lib/proxy.ts', 'src/lib/upstream.ts', 'src/lib/logs.ts'])(
    'keeps %s under MAX_FILE_LINES',
    (file) => {
      expect(lineCount(file), `${file} exceeds MAX_FILE_LINES`).toBeLessThan(1000);
    },
  );

  it('logs.ts still owns the log writer and the reader', () => {
    expect(typeof logs.insertRequestLog).toBe('function');
    expect(typeof logs.listRequestLogs).toBe('function');
    expect(typeof logs.draftFor).toBe('function');
    expect(typeof logs.persistLog).toBe('function');
  });
});
