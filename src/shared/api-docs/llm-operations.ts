import type { DocExample, DocField, DocOperation } from './types';

const MODEL_FIELDS: readonly DocField[] = [
  { name: 'model', type: 'string', required: true, descriptionKey: 'docs.field.model' },
  { name: 'messages', type: 'array', required: true, descriptionKey: 'docs.field.messages' },
  { name: 'max_tokens', type: 'integer', required: false,
    descriptionKey: 'docs.field.maxTokens' },
  { name: 'stream', type: 'boolean', required: false,
    descriptionKey: 'docs.field.stream', defaultValue: 'false' },
];

function makeLlmExample(protocol: 'openai' | 'anthropic', stream: boolean): DocExample {
  const isAnthropic = protocol === 'anthropic';
  return {
    id: `${protocol}-${stream ? 'sse' : 'json'}`,
    titleKey: stream ? 'docs.example.stream' : 'docs.example.json',
    method: 'POST',
    path: isAnthropic ? '/api/v1/messages' : '/api/v1/chat/completions',
    headers: {
      ...(isAnthropic ? { 'anthropic-version': '2023-06-01' } : {}),
      ...(stream ? { Accept: 'text/event-stream' } : {}),
    },
    body: { model: 'REPLACE_WITH_DISCOVERED_MODEL',
      messages: [{ role: 'user', content: 'Hello, world' }], max_tokens: 64, stream },
    responseKind: stream ? 'sse' : 'json',
    workflowKind: 'request',
    successStatuses: [200],
    responseContentTypes: [stream ? 'text/event-stream' : 'application/json'],
    ...(stream ? { responseText: isAnthropic
      ? 'event: content_block_delta\ndata: {"type":"content_block_delta",' +
        '"delta":{"type":"text_delta","text":"Hello"}}\n\n' +
        'event: message_stop\ndata: {"type":"message_stop"}\n\n'
      : 'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n' }
      : { responseExample: isAnthropic
        ? { id: 'message-example', type: 'message', role: 'assistant',
          content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn',
          usage: { input_tokens: 10, output_tokens: 2 } }
        : { id: 'chat-example', object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content: 'Hello' },
            finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 2 } } }),
    noteKeys: ['docs.example.modelNote', 'docs.example.note'],
  };
}

export const LLM_OPERATIONS: readonly DocOperation[] = [
  {
    /**
     * The platform skill library's discovery surface: the gateway hands the Agent the procedures
     * it would otherwise have to install locally (README §20). Two operations, both keyed.
     */
    id: 'skills-index', method: 'GET', path: '/api/v1/skills', auth: 'key', fields: [],
    successStatuses: [200], responseType: 'application/json',
    sourcePath: 'src/app/api/v1/skills/route.ts',
    examples: [{ id: 'skills-list', titleKey: 'docs.example.json', method: 'GET',
      path: '/api/v1/skills', responseKind: 'json', workflowKind: 'request',
      successStatuses: [200], responseContentTypes: ['application/json'],
      responseExample: { object: 'list', has_more: false, data: [{ slug: 'report-weekly',
        name: 'Weekly report', description: 'Writes the weekly report from the template',
        when: 'the user asks for the weekly report', tags: ['writing'], version: 3,
        scope: 'platform', units: 412 }] },
      noteKeys: ['docs.skills.body', 'docs.skills.headers'] }],
  },
  {
    id: 'skill-full', method: 'GET', path: '/api/v1/skills/{slug}', auth: 'key', fields: [],
    successStatuses: [200, 304], responseType: 'text/markdown',
    sourcePath: 'src/app/api/v1/skills/[slug]/route.ts',
    examples: [{ id: 'skill-markdown', titleKey: 'docs.example.binary', method: 'GET',
      path: '/api/v1/skills/{slug}', pathParameters: { slug: 'ARAGON_SKILL_SLUG' },
      responseKind: 'binary', workflowKind: 'request',
      successStatuses: [200], responseContentTypes: ['text/markdown'],
      headers: { 'If-None-Match': '"0123456789abcdef"' },
      noteKeys: ['docs.skills.body', 'docs.skills.segment'] }],
  },

  {
    id: 'skill-feedback', method: 'POST', path: '/api/v1/skills/{slug}/feedback',
    auth: 'key',
    fields: [
      { name: 'slug', type: 'path string', required: true,
        descriptionKey: 'docs.field.skillSlug' },
      { name: 'verdict', type: 'string', required: true,
        descriptionKey: 'docs.field.verdict' },
      { name: 'note', type: 'string', required: false,
        descriptionKey: 'docs.field.verdictNote' },
    ],
    successStatuses: [200], responseType: 'application/json',
    sourcePath: 'src/app/api/v1/skills/[slug]/feedback/route.ts',
    examples: [{ id: 'skill-feedback-json', titleKey: 'docs.example.json', method: 'POST',
      path: '/api/v1/skills/{slug}/feedback',
      pathParameters: { slug: 'ARAGON_SKILL_SLUG' },
      body: { verdict: 'helped', note: 'the template saved a rewrite' },
      responseKind: 'json', workflowKind: 'request',
      successStatuses: [200], responseContentTypes: ['application/json'],
      responseExample: { data: { helped: 4, misleading: 0, flagged: false, pinCleared: false } },
      noteKeys: ['docs.skills.feedback'] }],
  },
  {
    id: 'models', method: 'GET', path: '/api/v1/models', auth: 'key', fields: [],
    successStatuses: [200], responseType: 'application/json',
    sourcePath: 'src/app/api/v1/models/route.ts',
    examples: [{ id: 'models-json', titleKey: 'docs.example.json', method: 'GET',
      path: '/api/v1/models', responseKind: 'json', workflowKind: 'request',
      successStatuses: [200], responseContentTypes: ['application/json'],
      responseExample: { object: 'list', data: [{ id: 'public-model-id', object: 'model',
        owned_by: 'gateway', provider: 'openai', display_name: 'Public model' }] },
      noteKeys: ['docs.discovery.body'] }],
  },
  {
    id: 'plan', method: 'GET', path: '/api/v1/plan', auth: 'key', fields: [],
    successStatuses: [200], responseType: 'application/json',
    sourcePath: 'src/app/api/v1/plan/route.ts',
    examples: [{ id: 'plan-json', titleKey: 'docs.example.json', method: 'GET',
      path: '/api/v1/plan', responseKind: 'json', workflowKind: 'request',
      successStatuses: [200], responseContentTypes: ['application/json'],
      responseExample: { data: { plan: { id: 'advanced', name: 'Advanced', tier: 'premium' },
        period: { start: 1795000000000, end: 1797592000000 },
        limits: { requests: 50000, tokens: 10000000, rpm: 60, keys: 10, mediaQuotaPct: 200 },
        usage: { windowStart: 1795000000000, resetsAt: 1797592000000, requests: 7420,
          inputTokens: 812345, outputTokens: 402110, activeKeys: 3 }, exempt: false } },
      noteKeys: ['docs.discovery.plan'] }],
  },
  {
    id: 'openai-chat', method: 'POST', path: '/api/v1/chat/completions', auth: 'key',
    fields: MODEL_FIELDS, successStatuses: [200],
    responseType: 'application/json | text/event-stream',
    sourcePath: 'src/app/api/v1/chat/completions/route.ts',
    examples: [makeLlmExample('openai', false), makeLlmExample('openai', true)],
  },
  {
    id: 'anthropic-messages', method: 'POST', path: '/api/v1/messages', auth: 'key',
    fields: MODEL_FIELDS.map((field) => field.name === 'max_tokens'
      ? { ...field, required: true } : field),
    successStatuses: [200], responseType: 'application/json | text/event-stream',
    sourcePath: 'src/app/api/v1/messages/route.ts',
    examples: [makeLlmExample('anthropic', false), makeLlmExample('anthropic', true)],
  },
];
