import { injectEnvelope } from '@/lib/agent/inject/tail';
import type { TokenField } from '@/lib/agent/fast/payload';
import type { Protocol } from '@/lib/agent/types';

type Json = Record<string, unknown>;

/** The two envelope placements a probe compares. */
export type ProbeShape = 'tail_after_tool' | 'system';

/** The same history with no envelope: tells a placement problem from a tool-history one. */
export type ProbeRequest = ProbeShape | 'control';

export const PROBE_SHAPES: readonly ProbeShape[] = ['tail_after_tool', 'system'] as const;

/** Inert text: it asks for nothing but a one-word reply, and costs a handful of tokens. */
export const PROBE_ENVELOPE =
  '<aragon_agent version="probe">' +
  'Connectivity probe from the gateway. Reply with the single word OK.' +
  '</aragon_agent>';

const PROBE_MAX_TOKENS = 16;

function anthropicBase(model: string): Json {
  return {
    model,
    max_tokens: PROBE_MAX_TOKENS,
    tools: [
      { name: 'noop', description: 'noop', input_schema: { type: 'object', properties: {} } },
    ],
    messages: [
      { role: 'user', content: 'probe' },
      {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'probe_1', name: 'noop', input: {} }],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'probe_1', content: 'ok' }] },
    ],
  };
}

function openaiBase(model: string, tokenField: TokenField): Json {
  return {
    model,
    [tokenField]: PROBE_MAX_TOKENS,
    tools: [
      {
        type: 'function',
        function: {
          name: 'noop',
          description: 'noop',
          parameters: { type: 'object', properties: {} },
        },
      },
    ],
    messages: [
      { role: 'user', content: 'probe' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: 'probe_1', type: 'function', function: { name: 'noop', arguments: '{}' } },
        ],
      },
      { role: 'tool', tool_call_id: 'probe_1', content: 'ok' },
    ],
  };
}

/**
 * The request a probe sends. Both shapes share one tool-using history; only the envelope's
 * placement differs, and the envelope is put there by `injectEnvelope` itself, so what is
 * probed is byte-for-byte what real traffic would carry.
 */
export function buildProbeBody(
  protocol: Protocol,
  shape: ProbeRequest,
  upstreamModelId: string,
  tokenField: TokenField = 'max_tokens',
): Json {
  const base =
    protocol === 'anthropic'
      ? anthropicBase(upstreamModelId)
      : openaiBase(upstreamModelId, tokenField);
  if (shape === 'control') return base;
  const placement = shape === 'system' ? 'system' : 'tail';
  const placed = injectEnvelope(protocol, base, PROBE_ENVELOPE, placement);
  if (!placed.ok) throw new Error(`probe envelope could not be placed (${placed.reason})`);
  return placed.body;
}
