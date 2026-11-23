import type {
  AgentOverview,
  AgentPrefs,
  AgentRun,
  EraseScope,
  Gene,
  GeneFeedbackKind,
  GeneInput,
  GeneListItem,
  GeneRevision,
  GeneStatsDto,
  GeneTargetStatus,
  ImportResult,
  Inbox,
  Memory,
  MemoryInput,
  Page,
  PreviewRequest,
  PreviewResult,
  PrefsPatch,
  RunKind,
  RunStatus,
  TransferFormat,
} from '@/components/console/agent/agent-types';
import {
  normalizeGene,
  normalizeGeneListItem,
  normalizeImportResult,
  normalizeInbox,
  normalizeMemory,
  normalizeOverview,
  normalizePrefs,
  normalizePreview,
  normalizeRevision,
  normalizeRun,
} from './agent-shapes';
import {
  meRequest,
  requestMeBlob,
  unwrapData,
  unwrapList,
  type BlobResponse,
} from './transport';

/**
 * The member "RSI Evolution" client: `/api/me/agent/**` through the session cookie.
 *
 * Same transport, envelopes and 401 policy as every other scope. Responses are read through
 * `./agent-shapes`, so a payload that drifted never reaches a component as `undefined`.
 */

const BASE = '/agent';
const MAX_LIMIT = 100;

function enc(id: string): string {
  return encodeURIComponent(id);
}

function buildQuery(
  filter: Record<string, string | null | undefined>,
  limit?: number,
): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(filter)) {
    if (typeof value === 'string' && value.trim().length > 0) params.set(name, value.trim());
  }
  if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 1) {
    params.set('limit', String(Math.min(Math.trunc(limit), MAX_LIMIT)));
  }
  const query = params.toString();
  return query.length > 0 ? `?${query}` : '';
}

async function getData(path: string, signal?: AbortSignal): Promise<unknown> {
  return unwrapData<unknown>(await meRequest(`${BASE}${path}`, { signal }));
}

async function sendData(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const payload = await meRequest(`${BASE}${path}`, { method, body, signal });
  return payload === null ? null : unwrapData<unknown>(payload);
}

/* ---- prefs and overview ---------------------------------------------------------- */

export async function getAgentPrefs(signal?: AbortSignal): Promise<AgentPrefs> {
  return normalizePrefs(await getData('/prefs', signal));
}

export async function patchAgentPrefs(patch: PrefsPatch, signal?: AbortSignal): Promise<AgentPrefs> {
  return normalizePrefs(await sendData('/prefs', 'PATCH', patch, signal));
}

export async function getAgentOverview(signal?: AbortSignal): Promise<AgentOverview> {
  return normalizeOverview(await getData('/overview', signal));
}

/* ---- genes ---------------------------------------------------------------------- */

export interface GeneQuery {
  status?: string;
  type?: string;
  scope?: string;
  q?: string;
  cursor?: string | null;
  limit?: number;
}

export async function listAgentGenes(
  query: GeneQuery = {},
  signal?: AbortSignal,
): Promise<Page<GeneListItem>> {
  const suffix = buildQuery(
    { status: query.status, type: query.type, scope: query.scope, q: query.q, cursor: query.cursor },
    query.limit,
  );
  const page = unwrapList<unknown>(await meRequest(`${BASE}/genes${suffix}`, { signal }));
  return { data: page.data.map(normalizeGeneListItem), nextCursor: page.nextCursor };
}

export async function getAgentGene(id: string, signal?: AbortSignal): Promise<Gene> {
  return normalizeGene(await getData(`/genes/${enc(id)}`, signal));
}

export async function createAgentGene(input: GeneInput, signal?: AbortSignal): Promise<Gene> {
  return normalizeGene(await sendData('/genes', 'POST', input, signal));
}

export async function updateAgentGene(
  id: string,
  patch: Partial<GeneInput> & { expectedRevision?: number },
  signal?: AbortSignal,
): Promise<Gene> {
  return normalizeGene(await sendData(`/genes/${enc(id)}`, 'PATCH', patch, signal));
}

export async function deleteAgentGene(id: string, signal?: AbortSignal): Promise<void> {
  await sendData(`/genes/${enc(id)}`, 'DELETE', { confirm: true }, signal);
}

export async function sendGeneFeedback(
  id: string,
  kind: GeneFeedbackKind,
  signal?: AbortSignal,
): Promise<GeneStatsDto> {
  const raw = (await sendData(`/genes/${enc(id)}/feedback`, 'POST', { kind }, signal)) as
    | Record<string, unknown>
    | null;
  const stats = (raw ?? {}) as Record<string, unknown>;
  const read = (key: string): number => (typeof stats[key] === 'number' ? (stats[key] as number) : 0);
  return {
    served: read('served'),
    helped: read('helped'),
    misleading: read('misleading'),
    reinforced: read('reinforced'),
    lastServedAt: typeof stats.lastServedAt === 'number' ? stats.lastServedAt : null,
  };
}

export async function setAgentGeneStatus(
  id: string,
  to: GeneTargetStatus,
  signal?: AbortSignal,
): Promise<Gene> {
  return normalizeGene(await sendData(`/genes/${enc(id)}/status`, 'POST', { to }, signal));
}

export async function listGeneRevisions(id: string, signal?: AbortSignal): Promise<GeneRevision[]> {
  const raw = await getData(`/genes/${enc(id)}/revisions`, signal);
  return Array.isArray(raw) ? raw.map(normalizeRevision) : [];
}

export async function restoreGeneRevision(
  id: string,
  revision: number,
  signal?: AbortSignal,
): Promise<Gene> {
  return normalizeGene(await sendData(`/genes/${enc(id)}/revisions`, 'POST', { revision }, signal));
}

/* ---- memories ------------------------------------------------------------------- */

export interface MemoryQuery {
  load?: string;
  q?: string;
  cursor?: string | null;
  limit?: number;
}

export async function listAgentMemories(
  query: MemoryQuery = {},
  signal?: AbortSignal,
): Promise<Page<Memory>> {
  const suffix = buildQuery({ load: query.load, q: query.q, cursor: query.cursor }, query.limit);
  const page = unwrapList<unknown>(await meRequest(`${BASE}/memories${suffix}`, { signal }));
  return { data: page.data.map(normalizeMemory), nextCursor: page.nextCursor };
}

export async function getAgentMemory(id: string, signal?: AbortSignal): Promise<Memory> {
  return normalizeMemory(await getData(`/memories/${enc(id)}`, signal));
}

export async function createAgentMemory(
  input: Partial<MemoryInput> & { title: string; body: string },
  signal?: AbortSignal,
): Promise<Memory> {
  return normalizeMemory(await sendData('/memories', 'POST', input, signal));
}

export async function updateAgentMemory(
  id: string,
  patch: Partial<MemoryInput>,
  signal?: AbortSignal,
): Promise<Memory> {
  return normalizeMemory(await sendData(`/memories/${enc(id)}`, 'PATCH', patch, signal));
}

export async function deleteAgentMemory(id: string, signal?: AbortSignal): Promise<void> {
  await sendData(`/memories/${enc(id)}`, 'DELETE', { confirm: true }, signal);
}

export async function importAgentMemories(
  format: TransferFormat,
  content: string,
  signal?: AbortSignal,
): Promise<ImportResult> {
  return normalizeImportResult(await sendData('/memories/import', 'POST', { format, content }, signal));
}

/** `GET /memories/export?format=`: a file download. */
export async function exportAgentMemories(
  format: TransferFormat,
  signal?: AbortSignal,
): Promise<BlobResponse> {
  return requestMeBlob(`${BASE}/memories/export?format=${format}`, { signal });
}

/** `GET /genes/export`: the published genes as a downloadable pack. */
export async function exportAgentGenes(signal?: AbortSignal): Promise<BlobResponse> {
  return requestMeBlob(`${BASE}/genes/export`, { signal });
}

export interface GeneImportOutcome {
  created: number;
  duplicate: number;
  rejected: { index: number; reason: string }[];
}

/** `POST /genes/import`: a parsed pack; every gene lands in the inbox as a candidate. */
export async function importAgentGenes(pack: unknown, signal?: AbortSignal): Promise<GeneImportOutcome> {
  const raw = await sendData('/genes/import', 'POST', pack, signal);
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const rejected = Array.isArray(record.rejected) ? record.rejected : [];
  return {
    created: typeof record.created === 'number' ? record.created : 0,
    duplicate: typeof record.duplicate === 'number' ? record.duplicate : 0,
    rejected: rejected.map((entry) => {
      const item = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {};
      return {
        index: typeof item.index === 'number' ? item.index : 0,
        reason: typeof item.reason === 'string' ? item.reason : 'invalid',
      };
    }),
  };
}

/* ---- inbox, activity, preview --------------------------------------------------- */

export async function getAgentInbox(limit = 50, signal?: AbortSignal): Promise<Inbox> {
  return normalizeInbox(await getData(`/inbox${buildQuery({}, limit)}`, signal));
}

export interface InboxCount {
  /** False: the sidebar renders no badge at all. */
  available: boolean;
  count: number;
}

/** How many learned items wait for a decision (the sidebar badge); never throws on odd shapes. */
export async function getAgentInboxCount(signal?: AbortSignal): Promise<InboxCount> {
  const raw = await getData('/inbox/count', signal);
  const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const count = typeof record.count === 'number' && record.count > 0 ? Math.floor(record.count) : 0;
  return { available: record.available === true, count };
}

export interface InboxEdits {
  name?: string;
  title?: string;
  body?: string;
}

export async function resolveInboxItem(
  kind: 'gene' | 'memory',
  id: string,
  action: 'accept' | 'reject',
  edits?: InboxEdits,
  signal?: AbortSignal,
): Promise<void> {
  const body = edits && action === 'accept' ? { action, edits } : { action };
  await sendData(`/inbox/${kind}/${enc(id)}`, 'POST', body, signal);
}

export interface RunQuery {
  kind?: RunKind | '';
  status?: RunStatus | '';
  cursor?: string | null;
  limit?: number;
}

export async function listAgentRuns(
  query: RunQuery = {},
  signal?: AbortSignal,
): Promise<Page<AgentRun>> {
  const suffix = buildQuery({ kind: query.kind, status: query.status, cursor: query.cursor }, query.limit);
  const page = unwrapList<unknown>(await meRequest(`${BASE}/runs${suffix}`, { signal }));
  return { data: page.data.map(normalizeRun), nextCursor: page.nextCursor };
}

export async function previewAgentInjection(
  request: PreviewRequest,
  signal?: AbortSignal,
): Promise<PreviewResult> {
  return normalizePreview(await sendData('/preview', 'POST', request, signal));
}

/* ---- data ----------------------------------------------------------------------- */

/** `GET /data`: everything the Agent stores about the caller, as a JSON file. */
export async function exportAgentData(signal?: AbortSignal): Promise<BlobResponse> {
  return requestMeBlob(`${BASE}/data`, { signal });
}

export async function eraseAgentData(scope: EraseScope, signal?: AbortSignal): Promise<void> {
  await sendData('/data', 'DELETE', { confirm: true, scope }, signal);
}
