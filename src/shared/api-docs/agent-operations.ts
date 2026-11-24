import type { DocOperation } from './types';

/** The client self-check of the Agent layer; the headers are described in the section copy. */
export const AGENT_OPERATIONS: readonly DocOperation[] = [
  {
    id: 'agent-status', method: 'GET', path: '/api/v1/agent', auth: 'key', fields: [],
    successStatuses: [200], responseType: 'application/json',
    sourcePath: 'src/app/api/v1/agent/route.ts',
    examples: [{ id: 'agent-status-json', titleKey: 'docs.example.json', method: 'GET',
      path: '/api/v1/agent', responseKind: 'json', workflowKind: 'request',
      successStatuses: [200], responseContentTypes: ['application/json'],
      responseExample: { data: { layer: 'on', enabled: true, subject: true,
        user: { enabled: true, reflection: true, geneUse: true, memoryUse: true,
          geneLearning: 'suggest', memoryLearning: 'suggest' },
        models: [{ id: 'public-model-id', reflection: true, gene: true, memory: true,
          reflectionMode: 'after' }],
        counts: { genes: 12, memories: 37, inbox: 3 },
        capability: { enabled: true, active: true,
          sources: { lexicon: true, reflection: true, gap: true }, pass: true } } },
      noteKeys: ['docs.agentRouter.headers'] }],
  },
  {
    id: 'capability-guide', method: 'GET', path: '/api/v1/capabilities/{id}/guide',
    auth: 'key-or-session',
    fields: [
      { name: 'id', type: 'path string', required: true, descriptionKey: 'docs.field.capabilityId' },
      { name: 'lang', type: 'string', required: false, descriptionKey: 'docs.field.lang',
        defaultValue: 'en' },
      { name: 'shell', type: 'string', required: false, descriptionKey: 'docs.field.shell',
        defaultValue: 'posix' },
    ],
    successStatuses: [200], responseType: 'text/markdown',
    sourcePath: 'src/app/api/v1/capabilities/[id]/guide/route.ts',
    examples: [{ id: 'capability-guide-markdown', titleKey: 'docs.example.binary',
      method: 'GET', path: '/api/v1/capabilities/{id}/guide',
      pathParameters: { id: 'ARAGON_CAPABILITY_ID' }, responseKind: 'binary',
      workflowKind: 'request', successStatuses: [200],
      responseContentTypes: ['text/markdown'], noteKeys: ['docs.capabilityHints.guide'] }],
  },
];
