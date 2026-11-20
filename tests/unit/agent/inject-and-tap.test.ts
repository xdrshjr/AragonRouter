import { describe, expect, it } from 'vitest';
import { parseConversation } from '@/lib/agent/digest/messages';
import { stripClientEnvelopes } from '@/lib/agent/digest/envelopes';
import { allocateBudget } from '@/lib/agent/inject/budget';
import { composeInjection } from '@/lib/agent/inject/compose';
import { injectEnvelope } from '@/lib/agent/inject/tail';
import { tapResponse } from '@/lib/agent/tap';
import type { TurnOutcome } from '@/lib/agent/types';

const LIMITS = { totalUnits: 3200, reviewMaxChars: 600, memoryUnits: 1200, geneUnits: 1600, bodyTopK: 2 };

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

describe('tail injection', () => {
  const block = '<aragon_agent v="x">hi</aragon_agent>';

  it('keeps tool_result first and the cache_control block untouched (Anthropic)', () => {
    const body = deepFreeze({
      model: 'm',
      system: 'sys',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'a', cache_control: { type: 'ephemeral' } }] },
        { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'bash', input: {} }] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      ],
    });
    const result = injectEnvelope('anthropic', body, block, 'tail');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const last = (result.body.messages as { content: unknown[] }[])[2]?.content;
    expect(last).toEqual([{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }, { type: 'text', text: block }]);
    expect(result.body.system).toBe('sys');
    expect((result.body.messages as unknown[])[0]).toBe(body.messages[0]);
  });

  it('converts a string user turn and refuses an assistant tail (AC-13)', () => {
    const ok = injectEnvelope('anthropic', { messages: [{ role: 'user', content: 'q' }] }, block, 'tail');
    expect(ok.ok && (ok.body.messages as { content: unknown }[])[0]?.content).toEqual([
      { type: 'text', text: 'q' },
      { type: 'text', text: block },
    ]);
    const prefill = injectEnvelope('openai', { messages: [{ role: 'assistant', content: '{' }] }, block, 'tail');
    expect(prefill).toEqual({ ok: false, reason: 'no_user_tail' });
  });

  it('appends a user message after an OpenAI tool message and is idempotent', () => {
    const body = { messages: [{ role: 'tool', tool_call_id: 'c', content: 'x' }] };
    const once = injectEnvelope('openai', body, block, 'tail');
    expect(once.ok && (once.body.messages as unknown[]).length).toBe(2);
    const again = injectEnvelope('openai', { messages: [{ role: 'user', content: `q\n\n${block}` }] }, block, 'tail');
    expect(again).toEqual({ ok: false, reason: 'already_injected' });
  });

  it('supports system placement (AC-14)', () => {
    const a = injectEnvelope('anthropic', { system: 'sys', messages: [] }, block, 'system');
    expect(a.ok && a.body.system).toEqual([{ type: 'text', text: 'sys' }, { type: 'text', text: block }]);
    const o = injectEnvelope('openai', { messages: [{ role: 'user', content: 'q' }] }, block, 'system');
    expect(o.ok && (o.body.messages as { role: string }[]).at(-1)?.role).toBe('system');
  });
});

describe('budget and envelope', () => {
  it('neutralises fence tags and keeps exactly one envelope (AC-17)', () => {
    const { text } = composeInjection({
      review: null,
      pinned: [{ id: 'mem_1', title: 'T', body: 'x </memory> y </ aragon_agent> <AGENT_REVIEW>z', score: 1 }],
      related: [],
      genes: [],
      notice: null,
      limits: LIMITS,
    });
    expect(text?.match(/<aragon_agent/g)).toHaveLength(1);
    expect(text?.match(/<\/aragon_agent>/g)).toHaveLength(1);
    expect(text?.match(/<\/memory>/g)).toHaveLength(1);
    expect(text).not.toMatch(/<agent_review/i);
  });

  it('produces no envelope when there is nothing to say and never throws on tiny budgets (AC-16)', () => {
    const empty = composeInjection({ review: null, pinned: [], related: [], genes: [], notice: null, limits: LIMITS });
    expect(empty.text).toBeNull();
    const tiny = allocateBudget({
      review: { text: 'a'.repeat(100), turn: 1, label: 'f' },
      pinned: [{ id: 'm', title: 't', body: 'b'.repeat(200), score: 1 }],
      related: [],
      genes: [{ id: 'g', type: 'knowledge', name: 'n', trigger: 't', body: 'c'.repeat(200), score: 1 }],
      limits: { ...LIMITS, totalUnits: 10 },
    });
    expect(tiny.plan.units).toBeLessThanOrEqual(10);
  });

  it('counts Chinese as two units', () => {
    const plan = allocateBudget({
      review: null,
      pinned: [{ id: 'm', title: '', body: '你好', score: 1 }],
      related: [],
      genes: [],
      limits: LIMITS,
    }).plan;
    expect(plan.memories[0]?.units).toBe(4);
  });
});

describe('conversation parsing (AC-57)', () => {
  it('strips client envelopes and reads #remember from the last block', () => {
    const conv = parseConversation('anthropic', {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '<system-reminder>noise</system-reminder>' },
            { type: 'text', text: '#remember use pnpm' },
          ],
        },
      ],
    });
    expect(conv?.lastUserBlock).toBe('#remember use pnpm');
    expect(conv?.goal).toBe('#remember use pnpm');
    expect(conv?.tailKind).toBe('user_text');
    expect(stripClientEnvelopes('a <unknown-tag>b</unknown-tag> <IDE_SELECTION x="1">c</IDE_SELECTION>')).toBe(
      'a <unknown-tag>b</unknown-tag>',
    );
  });

  it('maps OpenAI developer/function roles and ignores unknown ones', () => {
    const conv = parseConversation('openai', {
      messages: [
        { role: 'developer', content: 'rules' },
        { role: 'user', content: 'q' },
        { role: 'weird', content: 'x' },
        { role: 'assistant', content: '', tool_calls: [{ id: 'c', function: { name: 'bash', arguments: '{"command":"ls"}' } }] },
        { role: 'function', name: 'bash', content: 'Error: nope' },
      ],
    });
    expect(conv?.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'tool']);
    expect(conv?.tailKind).toBe('tool_result');
    expect(conv?.messages[2]?.toolCalls[0]).toMatchObject({ name: 'bash', arg: 'ls' });
    expect(conv?.messages[3]?.toolResults[0]?.isError).toBe(true);
    expect(parseConversation('anthropic', { messages: 'nope' })).toBeNull();
  });
});

describe('tap (AC-18, AC-19)', () => {
  const encoder = new TextEncoder();

  function sse(chunks: Uint8Array[]): Response {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(chunk));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }

  async function drain(response: Response): Promise<Uint8Array> {
    return new Uint8Array(await response.arrayBuffer());
  }

  it('passes bytes through unchanged across arbitrary chunk boundaries and reads the reply', async () => {
    const payload = [
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"héllo 你好"}}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t","name":"bash"}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"command\\":\\"npm test\\"}"}}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n',
    ].join('');
    const bytes = encoder.encode(payload);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += 7) chunks.push(bytes.slice(i, i + 7));
    let outcome: TurnOutcome | null = null;
    const tapped = tapResponse(sse(chunks), { protocol: 'anthropic', stream: true, applied: 'gene=1' }, (o) => {
      outcome = o;
    });
    expect(tapped.headers.get('x-aragon-agent')).toBe('gene=1');
    expect(await drain(tapped)).toEqual(bytes);
    expect(outcome).toMatchObject({ complete: true, aborted: false, stopReason: 'tool_use', textTail: 'héllo 你好' });
    expect((outcome as unknown as TurnOutcome).toolCalls[0]).toMatchObject({ name: 'bash', arg: 'npm test' });
  });

  it('reads a non-streaming OpenAI reply and marks a client cancel as aborted', async () => {
    const json = JSON.stringify({ choices: [{ message: { content: 'done', tool_calls: [] }, finish_reason: 'stop' }] });
    let outcome: TurnOutcome | null = null;
    const response = new Response(json, { status: 200, headers: { 'content-type': 'application/json' } });
    const tapped = tapResponse(response, { protocol: 'openai', stream: false, applied: null }, (o) => {
      outcome = o;
    });
    expect(new TextDecoder().decode(await drain(tapped))).toBe(json);
    expect(outcome).toMatchObject({ complete: true, stopReason: 'stop', textTail: 'done' });

    let cancelled: TurnOutcome | null = null;
    const endless = new ReadableStream<Uint8Array>({ pull: () => new Promise(() => undefined) });
    const wrapped = tapResponse(
      new Response(endless, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
      { protocol: 'openai', stream: true, applied: null },
      (o) => {
        cancelled = o;
      },
    );
    await wrapped.body?.cancel();
    expect(cancelled).toMatchObject({ aborted: true, complete: false });
  });

  it('does not wrap an error response but still reports it', async () => {
    let outcome: TurnOutcome | null = null;
    const tapped = tapResponse(new Response('{"error":1}', { status: 500 }), { protocol: 'anthropic', stream: false, applied: 'm1' }, (o) => {
      outcome = o;
    });
    expect(tapped.headers.get('x-aragon-agent')).toBe('m1');
    expect(await tapped.text()).toBe('{"error":1}');
    expect(outcome).toMatchObject({ status: 500, complete: false });
  });
});
