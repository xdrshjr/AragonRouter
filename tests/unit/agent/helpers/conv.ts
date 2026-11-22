import type {
  NeutralConversation,
  NeutralMessage,
  ToolCallSketch,
  ToolResultSketch,
  TurnOutcome,
} from '@/lib/agent/types';

export function user(text: string, results: ToolResultSketch[] = []): NeutralMessage {
  return { role: 'user', text, toolCalls: [], toolResults: results };
}

export function assistant(text: string, calls: ToolCallSketch[] = []): NeutralMessage {
  return { role: 'assistant', text, toolCalls: calls, toolResults: [] };
}

export function call(id: string, name: string, arg = ''): ToolCallSketch {
  return { id, name, arg };
}

export function result(id: string, isError: boolean): ToolResultSketch {
  return { id, isError, preview: '' };
}

export function conversation(messages: NeutralMessage[], goal = 'fix the build'): NeutralConversation {
  const last = messages[messages.length - 1];
  return {
    protocol: 'anthropic',
    messages,
    goal,
    lastUserText: last?.text ?? '',
    lastUserBlock: last?.text ?? '',
    tailKind: last?.toolResults.length ? 'tool_result' : 'user_text',
    hasTools: messages.some((m) => m.toolCalls.length > 0),
    toolNames: [...new Set(messages.flatMap((m) => m.toolCalls.map((c) => c.name)))],
    assistantTurns: messages.filter((m) => m.role === 'assistant').length,
  };
}

export function outcome(patch: Partial<TurnOutcome> = {}): TurnOutcome {
  return {
    complete: true,
    aborted: false,
    status: 200,
    textTail: 'running the tests',
    toolCalls: [call('t9', 'bash', 'npm test')],
    stopReason: 'tool_use',
    ...patch,
  };
}
