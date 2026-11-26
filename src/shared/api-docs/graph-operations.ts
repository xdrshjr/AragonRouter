import type { DocOperation } from './types';

const RUN = '/api/v1/graphs/runs/{runId}';

/**
 * The graph workflow surface a client's Agent may call (spec GW §6.2, README §21.5).
 *
 * Four operations, all keyed, and deliberately narrow: the client can read which workflows it may
 * use, read where a run currently is, report that a step is done, and give up. It can never read
 * another account's graph, and no response here carries a definition body, an upstream or a
 * credential.
 *
 * The run endpoints exist because a client that *can* make HTTP calls should not have to parse an
 * envelope to know which step it is on - and because an explicit "this step is done" report is the
 * only advancement path that works when no fast model is configured.
 */
export const GRAPH_OPERATIONS: readonly DocOperation[] = [
  {
    id: 'graphs-index',
    method: 'GET',
    path: '/api/v1/graphs',
    auth: 'key',
    fields: [],
    successStatuses: [200],
    responseType: 'application/json',
    sourcePath: 'src/app/api/v1/graphs/route.ts',
    examples: [
      {
        id: 'graphs-list',
        titleKey: 'docs.example.json',
        method: 'GET',
        path: '/api/v1/graphs',
        responseKind: 'json',
        workflowKind: 'request',
        successStatuses: [200],
        responseContentTypes: ['application/json'],
        responseExample: {
          object: 'list',
          data: [
            {
              id: 'gw_3f9c1b2a4d',
              name: 'Review before publishing',
              status: 'published',
              triggers: { mode: 'deterministic' },
              lastRun: { id: 'r_8a1d2f4c', status: 'active', updatedAt: 1800000010000 },
            },
          ],
        },
        noteKeys: ['docs.graphs.body'],
      },
    ],
  },
  {
    id: 'graph-run',
    method: 'GET',
    path: RUN,
    auth: 'key',
    fields: [
      { name: 'runId', type: 'path string', required: true, descriptionKey: 'docs.field.runId' },
    ],
    successStatuses: [200],
    responseType: 'application/json',
    sourcePath: 'src/app/api/v1/graphs/runs/[runId]/route.ts',
    examples: [
      {
        id: 'graph-run-read',
        titleKey: 'docs.example.json',
        method: 'GET',
        path: RUN,
        pathParameters: { runId: 'ARAGON_RUN_ID' },
        responseKind: 'json',
        workflowKind: 'request',
        successStatuses: [200],
        responseContentTypes: ['application/json'],
        responseExample: {
          data: {
            runId: 'r_8a1d2f4c',
            workflowId: 'gw_3f9c1b2a4d',
            status: 'active',
            currentNode: {
              id: 'n_5b1e0a7c',
              title: 'Check every factual claim',
              purpose: 'Verify the claims and cite a source for each',
              doneWhen: 'Every claim has a source; unverified ones are marked',
            },
            stepsDone: 2,
            next: [
              { edgeId: 'e_11a2b3c4', label: 'passed', toTitle: 'Summarise the list' },
              { edgeId: 'e_22d4e5f6', label: 'blocked', toTitle: 'Ask the author' },
            ],
          },
        },
        noteKeys: ['docs.graphs.body'],
      },
    ],
  },
  {
    id: 'graph-report',
    method: 'POST',
    path: `${RUN}/events`,
    auth: 'key',
    fields: [
      { name: 'runId', type: 'path string', required: true, descriptionKey: 'docs.field.runId' },
      { name: 'outcome', type: 'string', required: true, descriptionKey: 'docs.field.outcome' },
      { name: 'note', type: 'string', required: false, descriptionKey: 'docs.field.note' },
    ],
    successStatuses: [200],
    responseType: 'application/json',
    sourcePath: 'src/app/api/v1/graphs/runs/[runId]/events/route.ts',
    examples: [
      {
        id: 'graph-report-json',
        titleKey: 'docs.example.json',
        method: 'POST',
        path: `${RUN}/events`,
        pathParameters: { runId: 'ARAGON_RUN_ID' },
        body: { outcome: 'ok', note: 'each claim now carries a source' },
        responseKind: 'json',
        workflowKind: 'request',
        successStatuses: [200],
        responseContentTypes: ['application/json'],
        responseExample: {
          data: {
            runId: 'r_8a1d2f4c',
            workflowId: 'gw_3f9c1b2a4d',
            status: 'active',
            currentNode: { id: 'n_7c2f9d31', title: 'Summarise the list', purpose: '', doneWhen: '' },
            stepsDone: 3,
            next: [],
          },
          advanced: true,
        },
        noteKeys: ['docs.graphs.events'],
      },
    ],
  },
  {
    id: 'graph-abandon',
    method: 'POST',
    path: `${RUN}/abandon`,
    auth: 'key',
    fields: [
      { name: 'runId', type: 'path string', required: true, descriptionKey: 'docs.field.runId' },
    ],
    successStatuses: [200],
    responseType: 'application/json',
    sourcePath: 'src/app/api/v1/graphs/runs/[runId]/abandon/route.ts',
    examples: [
      {
        id: 'graph-abandon-json',
        titleKey: 'docs.example.json',
        method: 'POST',
        path: `${RUN}/abandon`,
        pathParameters: { runId: 'ARAGON_RUN_ID' },
        responseKind: 'json',
        workflowKind: 'request',
        successStatuses: [200],
        responseContentTypes: ['application/json'],
        responseExample: {
          data: { runId: 'r_8a1d2f4c', status: 'abandoned', endReason: 'user' },
        },
        noteKeys: ['docs.graphs.events'],
      },
    ],
  },
];
