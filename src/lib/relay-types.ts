import type { RelayLogDraft } from '@/lib/logs';
import type { Protocol } from '@/lib/types';

/** The answer of one relay call, plus the log row it is writing. */
export interface RelayResult {
  response: Response;
  /**
   * For `stream: true` this object is still live when the call returns: the
   * stream transformer fills in latency, tokens and error state while the bytes
   * flow through, and persists the row when the stream flushes.
   */
  log: RelayLogDraft;
  provider: { id: string; name: string } | null;
}

export interface RelayOptions {
  protocol: Protocol;
  request: Request;
  body: Record<string, unknown>;
  apiKeyId?: string | null;
  /** Owner of the key (`null` = system level key); the agent layer's subject. */
  ownerUserId?: string | null;
  /** `x-aragon-conversation`: a client-chosen id that separates conversations. */
  conversationHint?: string | null;
  /** Injection point for tests (defaults to the global `fetch`). */
  fetchImpl?: typeof fetch;
}
