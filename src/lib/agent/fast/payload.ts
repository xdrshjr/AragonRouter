import type { Protocol } from '@/lib/agent/types';

export type TokenField = 'max_tokens' | 'max_completion_tokens';

export interface FastBodyInput {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  tokenField?: TokenField;
}

/** Request body of one fast call: temperature 0, no tools, no thinking (spec 5.7.2). */
export function buildFastBody(protocol: Protocol, input: FastBodyInput): Record<string, unknown> {
  if (protocol === 'anthropic') {
    return {
      model: input.model,
      max_tokens: input.maxTokens,
      temperature: 0,
      system: input.system,
      messages: [{ role: 'user', content: input.user }],
    };
  }
  return {
    model: input.model,
    [input.tokenField ?? 'max_tokens']: input.maxTokens,
    temperature: 0,
    messages: [
      { role: 'system', content: input.system },
      { role: 'user', content: input.user },
    ],
  };
}

export interface FastAnswer {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
}

function rec(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function anthropicText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => rec(block))
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('');
}

function openaiText(choices: unknown): string {
  const first = Array.isArray(choices) ? rec(choices[0]) : {};
  const content = rec(first.message).content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => rec(part).text).filter((t) => typeof t === 'string').join('');
}

/** Pull the reply text and token usage out of an upstream JSON answer; `null` if unusable. */
export function extractFastAnswer(protocol: Protocol, raw: string): FastAnswer | null {
  let json: Record<string, unknown>;
  try {
    json = rec(JSON.parse(raw));
  } catch {
    return null;
  }
  const usage = rec(json.usage);
  const text =
    protocol === 'anthropic' ? anthropicText(json.content) : openaiText(json.choices);
  if (!text && !('content' in json) && !('choices' in json)) return null;
  const input = protocol === 'anthropic' ? usage.input_tokens : usage.prompt_tokens;
  const output = protocol === 'anthropic' ? usage.output_tokens : usage.completion_tokens;
  return { text, inputTokens: count(input), outputTokens: count(output) };
}

/** True for a 400 that complains about the token-limit field (the other spelling is needed). */
export function isTokenFieldError(status: number, bodyText: string): boolean {
  return status === 400 && /max_completion_tokens|max_tokens/i.test(bodyText);
}

const learned = new Map<string, TokenField>();

function learnKey(providerId: string, modelId: string): string {
  return `${providerId}\u0000${modelId}`;
}

/** The token field a (provider, model) pair is known to accept; default `max_tokens`. */
export function tokenFieldFor(providerId: string, modelId: string): TokenField {
  return learned.get(learnKey(providerId, modelId)) ?? 'max_tokens';
}

export function learnTokenField(providerId: string, modelId: string, field: TokenField): void {
  learned.set(learnKey(providerId, modelId), field);
  if (learned.size > 500) learned.delete(learned.keys().next().value as string);
}

export function otherTokenField(field: TokenField): TokenField {
  return field === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
}

export function resetLearnedTokenFieldsForTests(): void {
  learned.clear();
}
