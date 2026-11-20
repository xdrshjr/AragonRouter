import { MEMORY_COMMAND_PREFIXES } from '@/lib/agent/limits';
import { AgentError } from '@/lib/agent/errors';
import { createMemory, findLiveMemory } from '@/lib/agent/memory/repository';
import { screenSecrets } from '@/lib/agent/secrets';
import { clip, memoryFingerprint, singleLine } from '@/lib/agent/text';
import type { NeutralConversation } from '@/lib/agent/types';

/**
 * The text after `#remember` / `#记住` when the last user message (envelope-stripped, last
 * text block) starts with one of the three command prefixes; otherwise `null`.
 * Only a plain user turn counts: a tool-result tail never triggers a command.
 */
export function detectMemoryCommand(conv: NeutralConversation): string | null {
  if (conv.tailKind !== 'user_text') return null;
  const block = conv.lastUserBlock.trimStart();
  const lower = block.toLowerCase();
  for (const prefix of MEMORY_COMMAND_PREFIXES) {
    if (!lower.startsWith(prefix.toLowerCase())) continue;
    const text = block.slice(prefix.length).trim();
    return text.length > 0 ? text : null;
  }
  return null;
}

export type MemoryCommandResult =
  | { status: 'saved'; id: string; reused: boolean }
  | { status: 'secret' }
  | { status: 'failed' };

export interface MemoryCommandContext {
  perUserCap: number;
  now?: number;
}

/**
 * Save the command text as an active `auto` memory (title = first 40 characters).
 * Synchronous, idempotent through the body fingerprint (a retry reuses the row) and never
 * throws: the caller turns the result into an `<agent_notice>`.
 */
export function saveMemoryCommand(
  userId: string,
  _keyId: string,
  text: string,
  ctx: MemoryCommandContext,
): MemoryCommandResult {
  try {
    if (screenSecrets({ text })) return { status: 'secret' };
    const body = text.trim();
    const existing = findLiveMemory(userId, {
      scopeKind: 'user',
      scopeKey: null,
      fingerprint: memoryFingerprint(body),
    });
    if (existing) return { status: 'saved', id: existing.id, reused: true };
    const created = createMemory(
      userId,
      { title: clip(singleLine(body), 40) || 'Note', body, load: 'auto', source: 'command' },
      { perUserCap: ctx.perUserCap, now: ctx.now },
    );
    return { status: 'saved', id: created.id, reused: false };
  } catch (error) {
    if (error instanceof AgentError && error.code === 'AGENT_SECRET_DETECTED') return { status: 'secret' };
    return { status: 'failed' };
  }
}
