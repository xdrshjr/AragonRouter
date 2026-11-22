import { createMemberUser, prepareTestEnv } from '../../test-helpers';
import { resetIndexCachesForTests } from '@/lib/agent/gene/index-cache';
import type {
  NeutralConversation,
  NeutralMessage,
  TailKind,
  ToolCallSketch,
  ToolResultSketch,
} from '@/lib/agent/types';

/** Fresh in-memory database with two members; returns their ids. */
export function setupStore(): { a: string; b: string } {
  prepareTestEnv();
  resetIndexCachesForTests();
  return { a: createMemberUser('agent-a').id, b: createMemberUser('agent-b').id };
}

export function msg(
  role: NeutralMessage['role'],
  text: string,
  calls: ToolCallSketch[] = [],
  results: ToolResultSketch[] = [],
): NeutralMessage {
  return { role, text, toolCalls: calls, toolResults: results };
}

export interface ConvOptions {
  goal?: string;
  tail?: TailKind;
  lastBlock?: string;
  hasTools?: boolean;
}

/** A neutral conversation whose last user text is `last`. */
export function convOf(
  last: string,
  messages: NeutralMessage[] = [],
  options: ConvOptions = {},
): NeutralConversation {
  const all = [...messages, msg('user', last)];
  return {
    protocol: 'anthropic',
    messages: all,
    goal: options.goal ?? last,
    lastUserText: last,
    lastUserBlock: options.lastBlock ?? last,
    tailKind: options.tail ?? 'user_text',
    hasTools: options.hasTools ?? all.some((m) => m.toolCalls.length > 0),
    toolNames: [...new Set(all.flatMap((m) => m.toolCalls.map((c) => c.name)))],
    assistantTurns: all.filter((m) => m.role === 'assistant').length,
  };
}

export const GENE_INPUT = {
  type: 'knowledge' as const,
  name: 'Commit message style',
  purpose: 'Keep history readable',
  trigger: 'writing commit messages',
  body: 'Use English, imperative mood, no emoji. Subject at most 72 chars.',
  tags: ['git', 'commit'],
};

export const CTX = { limits: { perUserCap: 300 }, actor: 'user' as const };
