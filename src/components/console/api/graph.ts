/**
 * The graph client scope (spec GW item 78).
 *
 * Every console scope is the same three lines: declare endpoints, unwrap envelopes, hand back a
 * shaped DTO. The single `fetch` stays in `./transport.ts`, which is the only module that knows
 * about cookies, 401s and the API prefix - a second fetch would be a second policy.
 */
import {
  adminRequest,
  meRequest,
  requestMeBlob,
  unwrapData,
  unwrapList,
  type BlobResponse,
} from './transport';
import {
  readDetail,
  readPlanJob,
  readRevision,
  readRun,
  readSimulation,
  readStats,
  readSummary,
  readTimeline,
  readTrigger,
  readValidation,
} from './graph-shapes';
import type {
  GraphDefinitionView,
  GraphDetailView,
  GraphPlanJobView,
  GraphRevisionView,
  GraphRunStatusView,
  GraphRunTimelineView,
  GraphRunView,
  GraphSettingsView,
  GraphSimulateView,
  GraphStatsView,
  GraphStatusView,
  GraphSummaryView,
  GraphTriggerView,
  GraphValidateView,
} from '@/components/console/graphs/graph-types';

export type {
  GraphDefinitionView,
  GraphDetailView,
  GraphPlanJobView,
  GraphRevisionView,
  GraphRunStatusView,
  GraphRunTimelineView,
  GraphRunView,
  GraphSettingsView,
  GraphSimulateView,
  GraphStatsView,
  GraphStatusView,
  GraphSummaryView,
  GraphTriggerView,
  GraphValidateView,
} from '@/components/console/graphs/graph-types';

export interface GraphQuery {
  status?: GraphStatusView;
  enabled?: boolean;
  search?: string;
  limit?: number;
  cursor?: string | null;
}

function queryString(query: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text.length > 0 ? `?${text}` : '';
}

export interface GraphListResult {
  rows: GraphSummaryView[];
  nextCursor: string | null;
  total: number;
}

/** One page of the caller's own graphs. */
export async function listMyGraphs(query: GraphQuery = {}): Promise<GraphListResult> {
  const payload = await meRequest(`/graphs${queryString({ ...query })}`);
  const page = unwrapList<unknown>(payload);
  const rows = page.data.map(readSummary).filter((row): row is GraphSummaryView => row !== null);
  const total = typeof (payload as { total?: unknown }).total === 'number' ? (payload as { total: number }).total : rows.length;
  return { rows, nextCursor: page.nextCursor, total };
}

export async function getMyGraph(id: string): Promise<GraphDetailView> {
  const detail = readDetail(unwrapData<unknown>(await meRequest(`/graphs/${encodeURIComponent(id)}`)));
  if (!detail) throw new Error('the graph answer was not readable');
  return detail;
}

export interface GraphWriteBody {
  name: string;
  description?: string;
  definition: GraphDefinitionView;
  models?: string[] | null;
  tiers?: string[] | null;
  tags?: string[];
  revision?: number;
  note?: string;
}

export async function createMyGraph(body: GraphWriteBody): Promise<GraphDetailView> {
  const detail = readDetail(unwrapData<unknown>(await meRequest('/graphs', { method: 'POST', body })));
  if (!detail) throw new Error('the created graph was not readable');
  return detail;
}

/** `revision` is required by the route: it is what turns a concurrent edit into a 409, not a loss. */
export async function updateMyGraph(id: string, body: GraphWriteBody): Promise<GraphDetailView> {
  const detail = readDetail(
    unwrapData<unknown>(await meRequest(`/graphs/${encodeURIComponent(id)}`, { method: 'PATCH', body })),
  );
  if (!detail) throw new Error('the saved graph was not readable');
  return detail;
}

export async function deleteMyGraph(id: string): Promise<void> {
  await meRequest(`/graphs/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export type GraphStateAction = 'publish' | 'archive' | 'enable' | 'disable';

export async function setMyGraphState(id: string, action: GraphStateAction): Promise<GraphDetailView> {
  const detail = readDetail(
    unwrapData<unknown>(
      await meRequest(`/graphs/${encodeURIComponent(id)}/state`, { method: 'POST', body: { action } }),
    ),
  );
  if (!detail) throw new Error('the state answer was not readable');
  return detail;
}

export async function validateMyGraph(id: string, definition: GraphDefinitionView): Promise<GraphValidateView> {
  return readValidation(
    unwrapData<unknown>(await meRequest(`/graphs/${encodeURIComponent(id)}/validate`, { method: 'POST', body: { definition } })),
  );
}

export async function simulateMyGraph(
  id: string,
  message: string,
  protocol: 'anthropic' | 'openai' = 'anthropic',
): Promise<GraphSimulateView> {
  return readSimulation(
    unwrapData<unknown>(
      await meRequest(`/graphs/${encodeURIComponent(id)}/simulate`, { method: 'POST', body: { message, protocol } }),
    ),
  );
}

export async function listMyRevisions(id: string): Promise<GraphRevisionView[]> {
  const payload = await meRequest(`/graphs/${encodeURIComponent(id)}/revisions`);
  return unwrapData<unknown[]>(payload).map(readRevision).filter((row): row is GraphRevisionView => row !== null);
}

export async function revertMyGraph(id: string, revision: number, note?: string): Promise<GraphDetailView> {
  const detail = readDetail(
    unwrapData<unknown>(
      await meRequest(`/graphs/${encodeURIComponent(id)}/revisions`, { method: 'POST', body: { revision, note } }),
    ),
  );
  if (!detail) throw new Error('the reverted graph was not readable');
  return detail;
}

export async function listMyTriggers(id: string): Promise<GraphTriggerView[]> {
  const payload = await meRequest(`/graphs/${encodeURIComponent(id)}/triggers`);
  return unwrapData<unknown[]>(payload).map(readTrigger).filter((row): row is GraphTriggerView => row !== null);
}

export async function saveMyTriggers(id: string, triggers: GraphTriggerView[]): Promise<GraphTriggerView[]> {
  const payload = await meRequest(`/graphs/${encodeURIComponent(id)}/triggers`, {
    method: 'PUT',
    body: {
      triggers: triggers.map((trigger) => ({
        kind: trigger.kind,
        value: trigger.value,
        weight: trigger.weight,
        enabled: trigger.enabled,
      })),
    },
  });
  return unwrapData<unknown[]>(payload).map(readTrigger).filter((row): row is GraphTriggerView => row !== null);
}

export async function listMyRuns(
  id: string,
  query: { status?: GraphRunStatusView; limit?: number; cursor?: string | null } = {},
): Promise<GraphRunView[]> {
  const payload = await meRequest(`/graphs/${encodeURIComponent(id)}/runs${queryString({ ...query })}`);
  return unwrapData<unknown[]>(payload).map(readRun).filter((row): row is GraphRunView => row !== null);
}

export async function getRunTimeline(runId: string): Promise<GraphRunTimelineView> {
  const timeline = readTimeline(unwrapData<unknown>(await meRequest(`/graphs/runs/${encodeURIComponent(runId)}`)));
  if (!timeline) throw new Error('the run timeline was not readable');
  return timeline;
}

export async function planMyGraph(intent: string): Promise<GraphPlanJobView> {
  const payload = await meRequest('/graphs/plan', { method: 'POST', body: { intent } });
  const data = unwrapData<{ jobId?: unknown }>(payload);
  const job = readPlanJob({ jobId: data.jobId, status: 'queued', intent });
  if (!job) throw new Error('the plan job was not readable');
  return job;
}

export async function getPlanJob(jobId: string): Promise<GraphPlanJobView> {
  const job = readPlanJob(unwrapData<unknown>(await meRequest(`/graphs/plan/${encodeURIComponent(jobId)}`)));
  if (!job) throw new Error('the plan job was not readable');
  return job;
}

export async function applyPlanJob(jobId: string): Promise<GraphDetailView> {
  const detail = readDetail(
    unwrapData<unknown>(await meRequest(`/graphs/plan/${encodeURIComponent(jobId)}/apply`, { method: 'POST' })),
  );
  if (!detail) throw new Error('the applied draft was not readable');
  return detail;
}

export async function importMyGraph(filename: string, content: string): Promise<GraphDetailView> {
  const detail = readDetail(
    unwrapData<unknown>(await meRequest('/graphs/import', { method: 'POST', body: { filename, content } })),
  );
  if (!detail) throw new Error('the imported graph was not readable');
  return detail;
}

export async function exportMyGraph(id: string): Promise<BlobResponse> {
  return requestMeBlob(`/graphs/${encodeURIComponent(id)}/export`);
}

export async function listTemplates(): Promise<GraphSummaryView[]> {
  const payload = await meRequest('/graphs/templates');
  return unwrapData<unknown[]>(payload).map(readSummary).filter((row): row is GraphSummaryView => row !== null);
}

export async function adoptTemplate(id: string): Promise<GraphDetailView> {
  const detail = readDetail(
    unwrapData<unknown>(await meRequest(`/graphs/templates/${encodeURIComponent(id)}/adopt`, { method: 'POST' })),
  );
  if (!detail) throw new Error('the adopted template was not readable');
  return detail;
}

/* ---- administrator ---------------------------------------------------------------- */

export async function listAdminGraphs(query: GraphQuery & { scope?: 'user' | 'platform'; owner?: string } = {}) {
  const payload = await adminRequest(`/graphs${queryString({ ...query })}`);
  const page = unwrapList<unknown>(payload);
  return {
    rows: page.data.map(readSummary).filter((row): row is GraphSummaryView => row !== null),
    nextCursor: page.nextCursor,
  };
}

export async function setAdminGraphState(id: string, action: GraphStateAction): Promise<GraphDetailView> {
  const detail = readDetail(
    unwrapData<unknown>(
      await adminRequest(`/graphs/${encodeURIComponent(id)}/state`, { method: 'POST', body: { action } }),
    ),
  );
  if (!detail) throw new Error('the state answer was not readable');
  return detail;
}

export async function getGraphSettings(): Promise<GraphSettingsView> {
  return unwrapData<GraphSettingsView>(await adminRequest('/graphs/settings'));
}

export async function saveGraphSettings(patch: Partial<GraphSettingsView['graph']>): Promise<GraphSettingsView['graph']> {
  const payload = await adminRequest('/graphs/settings', { method: 'PUT', body: { graph: patch } });
  return unwrapData<{ graph: GraphSettingsView['graph'] }>(payload).graph;
}

export async function getGraphStats(days = 7): Promise<GraphStatsView> {
  return readStats(unwrapData<unknown>(await adminRequest(`/graphs/stats${queryString({ days })}`)));
}
