import {
  readAdminSkillDetail,
  readAdminSkillList,
  readDryRun,
  readFileList,
  readImportJob,
  readImportList,
  readMintedShare,
  readOfferList,
  readOfferOutcome,
  readPackOutcome,
  readRevisionList,
  readSettings,
  readShare,
  readShareList,
  readSkillDetail,
  readSkillList,
  readStats,
  type SkillConfigView,
  readUploadResult,
  type SkillAdminDetail,
  type SkillAdminRow,
  type SkillDetail,
  type SkillDryRunView,
  type SkillFileView,
  type SkillImportView,
  type SkillOfferView,
  type SkillPackOutcome,
  type SkillRevisionView,
  type SkillRow,
  type SkillSettingsView,
  type SkillShareView,
  type SkillStatsView,
  type SkillUploadView,
} from './skills-shapes';
import {
  adminRequest,
  meRequest,
  requestBlob,
  requestMeBlob,
  unwrapData,
  unwrapList,
  type BlobResponse,
} from './transport';

/**
 * The skill library client: `/api/me/skills/**` (a member's own rows) and
 * `/api/admin/skills/**` (the platform library, the review queue, settings, dry run, stats).
 *
 * Both surfaces answer the same envelopes as every other console scope, so this module only
 * declares endpoints: `./transport` owns the prefix, the cookie, the 401 policy and the
 * single `fetch`, and `./skills-shapes` owns the field-level validation. Every function
 * returns an unwrapped DTO - a component never sees `{data}`.
 */

/** The statuses a `POST /state` may set. */
export type SkillStateValue = 'draft' | 'published' | 'archived';

/** The review action an administrator takes on an offer. */
export type SkillOfferAction = 'adopt' | 'reject';

/** The days windows `GET /stats` accepts. */
export type SkillStatsDays = 7 | 30 | 90;

/** `SkillInput` of the service layer, as the write endpoints accept it. */
export interface SkillInputBody {
  slug?: string;
  name?: string;
  description?: string;
  whenToUse?: string;
  body?: string;
  license?: string | null;
  tags?: readonly string[];
  models?: readonly string[] | null;
  tiers?: readonly string[] | null;
  enabled?: boolean;
  pinned?: boolean;
  source?: string;
  sourceUrl?: string | null;
  note?: string;
}

/** The list filter both surfaces understand (`owner`/`scope` are administrator-only). */
export interface SkillQuery {
  status?: string;
  source?: string;
  share?: string;
  scope?: string;
  owner?: string;
  enabled?: boolean;
  q?: string;
  cursor?: string | null;
  limit?: number;
}

/** The bound of one page; the routes clamp to the same number. */
const MAX_LIMIT = 100;

function enc(id: string): string {
  return encodeURIComponent(id);
}

function buildQuery(query: SkillQuery): string {
  const params = new URLSearchParams();
  for (const name of ['status', 'source', 'share', 'scope', 'owner', 'q', 'cursor'] as const) {
    const value = query[name];
    if (typeof value === 'string' && value.trim().length > 0) params.set(name, value.trim());
  }
  if (query.enabled !== undefined) params.set('enabled', query.enabled ? '1' : '0');
  if (typeof query.limit === 'number' && Number.isFinite(query.limit) && query.limit >= 1) {
    params.set('limit', String(Math.min(Math.trunc(query.limit), MAX_LIMIT)));
  }
  const suffix = params.toString();
  return suffix.length > 0 ? `?${suffix}` : '';
}

interface ScopeClient {
  request: (path: string, options?: Parameters<typeof meRequest>[1]) => Promise<unknown>;
  base: string;
}

const ME: ScopeClient = { request: meRequest, base: '/skills' };
const ADMIN: ScopeClient = { request: adminRequest, base: '/skills' };

async function getData(client: ScopeClient, path: string, signal?: AbortSignal): Promise<unknown> {
  return unwrapData<unknown>(await client.request(`${client.base}${path}`, { signal }));
}

async function sendData(
  client: ScopeClient,
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  const payload = await client.request(`${client.base}${path}`, { method, body, signal });
  return payload === null ? null : unwrapData<unknown>(payload);
}

/* ---- shared endpoint bodies ------------------------------------------------------- */

async function listRows<T>(
  client: ScopeClient,
  query: SkillQuery,
  reader: (value: unknown) => T[],
  signal?: AbortSignal,
): Promise<{ data: T[]; nextCursor: string | null }> {
  const page = unwrapList<unknown>(await client.request(`${client.base}${buildQuery(query)}`, { signal }));
  return { data: reader(page.data), nextCursor: page.nextCursor };
}

async function setState(
  client: ScopeClient,
  id: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  return sendData(client, `/${enc(id)}/state`, 'POST', body);
}

async function putFile(
  client: ScopeClient,
  id: string,
  path: string,
  content: string,
): Promise<SkillFileView[]> {
  return readFileList(await sendData(client, `/${enc(id)}/files`, 'PUT', { path, content }));
}

async function deleteFile(
  client: ScopeClient,
  id: string,
  path: string,
): Promise<SkillFileView[]> {
  const query = `?path=${encodeURIComponent(path)}`;
  return readFileList(await sendData(client, `/${enc(id)}/files${query}`, 'DELETE'));
}

async function listSharesOf(client: ScopeClient, id: string, signal?: AbortSignal) {
  return readShareList(await getData(client, `/${enc(id)}/shares`, signal));
}

async function mintShare(
  client: ScopeClient,
  id: string,
  input: { expiresInDays: number; maxUses?: number | null },
): Promise<{ share: SkillShareView; token: string }> {
  const body: Record<string, number> = { expiresInDays: Math.trunc(input.expiresInDays) };
  if (typeof input.maxUses === 'number' && input.maxUses > 0) body.maxUses = Math.trunc(input.maxUses);
  return readMintedShare(await sendData(client, `/${enc(id)}/shares`, 'POST', body));
}

async function revokeShare(
  client: ScopeClient,
  id: string,
  shareId: string,
): Promise<SkillShareView> {
  const query = `?shareId=${encodeURIComponent(shareId)}`;
  return readShare(await sendData(client, `/${enc(id)}/shares${query}`, 'DELETE'));
}

/* ---- member library --------------------------------------------------------------- */

export async function listMySkills(
  query: SkillQuery = {},
  signal?: AbortSignal,
): Promise<{ data: SkillRow[]; nextCursor: string | null }> {
  return listRows(ME, query, readSkillList, signal);
}

export async function getMySkill(id: string, signal?: AbortSignal): Promise<SkillDetail> {
  return readSkillDetail(await getData(ME, `/${enc(id)}`, signal));
}

export async function createMySkill(input: SkillInputBody, signal?: AbortSignal): Promise<SkillDetail> {
  return readSkillDetail(await sendData(ME, '', 'POST', input, signal));
}

export async function updateMySkill(
  id: string,
  patch: SkillInputBody,
  signal?: AbortSignal,
): Promise<SkillDetail> {
  return readSkillDetail(await sendData(ME, `/${enc(id)}`, 'PATCH', patch, signal));
}

export async function deleteMySkill(id: string, signal?: AbortSignal): Promise<void> {
  await sendData(ME, `/${enc(id)}?confirm=true`, 'DELETE', undefined, signal);
}

export async function setMySkillState(
  id: string,
  state: SkillStateValue,
  note?: string,
  signal?: AbortSignal,
): Promise<SkillDetail> {
  const body = note && note.trim().length > 0 ? { state, note: note.trim() } : { state };
  return readSkillDetail(await setState(ME, id, body));
}

export async function setMySkillEnabled(
  id: string,
  enabled: boolean,
  signal?: AbortSignal,
): Promise<SkillDetail> {
  return readSkillDetail(await setState(ME, id, { enabled }));
}

export async function setMySkillPinned(
  id: string,
  pinned: boolean,
  signal?: AbortSignal,
): Promise<SkillDetail> {
  return readSkillDetail(await setState(ME, id, { pinned }));
}

/** `share_state: none -> offered`: publish first, the route refuses a draft. */
export async function offerMySkill(id: string, signal?: AbortSignal): Promise<SkillDetail> {
  return readSkillDetail(await setState(ME, id, { share: 'offered' }));
}

export async function listMySkillRevisions(
  id: string,
  signal?: AbortSignal,
): Promise<SkillRevisionView[]> {
  return readRevisionList(await getData(ME, `/${enc(id)}/revisions`, signal));
}

export async function restoreMySkillRevision(
  id: string,
  revision: number,
  signal?: AbortSignal,
): Promise<SkillDetail> {
  return readSkillDetail(await sendData(ME, `/${enc(id)}/revisions`, 'POST', { revision }, signal));
}

export async function putMySkillFile(
  id: string,
  path: string,
  content: string,
): Promise<SkillFileView[]> {
  return putFile(ME, id, path, content);
}

export async function deleteMySkillFile(id: string, path: string): Promise<SkillFileView[]> {
  return deleteFile(ME, id, path);
}

export async function listMySkillShares(
  id: string,
  signal?: AbortSignal,
): Promise<SkillShareView[]> {
  return listSharesOf(ME, id, signal);
}

export async function mintMySkillShare(
  id: string,
  input: { expiresInDays: number; maxUses?: number | null },
): Promise<{ share: SkillShareView; token: string }> {
  return mintShare(ME, id, input);
}

export async function revokeMySkillShare(id: string, shareId: string): Promise<SkillShareView> {
  return revokeShare(ME, id, shareId);
}

/** `POST /skills/upload`: parse a `SKILL.md`; the server stores nothing. */
export async function uploadSkillFile(
  filename: string,
  content: string,
  signal?: AbortSignal,
): Promise<SkillUploadView> {
  return readUploadResult(await sendData(ME, '/upload', 'POST', { filename, content }, signal));
}

export async function listMySkillImports(signal?: AbortSignal): Promise<SkillImportView[]> {
  return readImportList(await getData(ME, '/imports', signal));
}

export async function createSkillImport(url: string, signal?: AbortSignal): Promise<SkillImportView> {
  return readImportJob(await sendData(ME, '/imports', 'POST', { url }, signal));
}

export async function getSkillImport(id: string, signal?: AbortSignal): Promise<SkillImportView> {
  return readImportJob(await getData(ME, `/imports/${enc(id)}`, signal));
}

/**
 * Apply a finished job's draft.
 *
 * `mode: 'refresh'` rewrites the skill an earlier import of the same page produced instead of
 * writing a second row; the server answers 200 there and 201 for a create.
 */
export async function applySkillImport(
  id: string,
  patch: { slug?: string; name?: string; mode?: 'create' | 'refresh' } = {},
  signal?: AbortSignal,
): Promise<SkillDetail> {
  return readSkillDetail(
    await sendData(ME, `/imports/${enc(id)}/apply`, 'POST', patch, signal),
  );
}

export async function cancelSkillImport(id: string, signal?: AbortSignal): Promise<void> {
  await sendData(ME, `/imports/${enc(id)}`, 'DELETE', undefined, signal);
}

/** `GET /skills/export`: a downloadable pack of the member's published rows. */
export async function exportMySkills(signal?: AbortSignal): Promise<BlobResponse> {
  return requestMeBlob(`${ME.base}/export`, { signal });
}

export async function importMySkills(
  pack: unknown,
  signal?: AbortSignal,
): Promise<SkillPackOutcome> {
  return readPackOutcome(await sendData(ME, '/import', 'POST', pack, signal));
}

/* ---- administrator surface -------------------------------------------------------- */

export async function listAdminSkills(
  query: SkillQuery = {},
  signal?: AbortSignal,
): Promise<{ data: SkillAdminRow[]; nextCursor: string | null }> {
  return listRows(ADMIN, query, readAdminSkillList, signal);
}

export async function getAdminSkill(id: string, signal?: AbortSignal): Promise<SkillAdminDetail> {
  return readAdminSkillDetail(await getData(ADMIN, `/${enc(id)}`, signal));
}

export async function createAdminSkill(
  input: SkillInputBody,
  signal?: AbortSignal,
): Promise<SkillAdminDetail> {
  return readAdminSkillDetail(await sendData(ADMIN, '', 'POST', input, signal));
}

export async function updateAdminSkill(
  id: string,
  patch: SkillInputBody,
  signal?: AbortSignal,
): Promise<SkillAdminDetail> {
  return readAdminSkillDetail(await sendData(ADMIN, `/${enc(id)}`, 'PATCH', patch, signal));
}

export async function deleteAdminSkill(id: string, signal?: AbortSignal): Promise<void> {
  await sendData(ADMIN, `/${enc(id)}?confirm=true`, 'DELETE', undefined, signal);
}

export async function setAdminSkillState(
  id: string,
  state: SkillStateValue,
  note?: string,
  signal?: AbortSignal,
): Promise<SkillAdminDetail> {
  const body = note && note.trim().length > 0 ? { state, note: note.trim() } : { state };
  return readAdminSkillDetail(await setState(ADMIN, id, body));
}

export async function setAdminSkillEnabled(
  id: string,
  enabled: boolean,
  signal?: AbortSignal,
): Promise<SkillAdminDetail> {
  return readAdminSkillDetail(await setState(ADMIN, id, { enabled }));
}

export async function setAdminSkillPinned(
  id: string,
  pinned: boolean,
  signal?: AbortSignal,
): Promise<SkillAdminDetail> {
  return readAdminSkillDetail(await setState(ADMIN, id, { pinned }));
}

export async function listAdminSkillRevisions(
  id: string,
  signal?: AbortSignal,
): Promise<SkillRevisionView[]> {
  return readRevisionList(await getData(ADMIN, `/${enc(id)}/revisions`, signal));
}

export async function restoreAdminSkillRevision(
  id: string,
  revision: number,
  signal?: AbortSignal,
): Promise<SkillAdminDetail> {
  return readAdminSkillDetail(
    await sendData(ADMIN, `/${enc(id)}/revisions`, 'POST', { revision }, signal),
  );
}

export async function putAdminSkillFile(
  id: string,
  path: string,
  content: string,
): Promise<SkillFileView[]> {
  return putFile(ADMIN, id, path, content);
}

export async function deleteAdminSkillFile(id: string, path: string): Promise<SkillFileView[]> {
  return deleteFile(ADMIN, id, path);
}

export async function listAdminSkillShares(
  id: string,
  signal?: AbortSignal,
): Promise<SkillShareView[]> {
  return listSharesOf(ADMIN, id, signal);
}

export async function mintAdminSkillShare(
  id: string,
  input: { expiresInDays: number; maxUses?: number | null },
): Promise<{ share: SkillShareView; token: string }> {
  return mintShare(ADMIN, id, input);
}

export async function revokeAdminSkillShare(id: string, shareId: string): Promise<SkillShareView> {
  return revokeShare(ADMIN, id, shareId);
}

/** The review queue: members' rows by `share_state`. */
export async function listSkillOffers(
  status: 'offered' | 'adopted' | 'rejected' = 'offered',
  signal?: AbortSignal,
): Promise<SkillOfferView[]> {
  return readOfferList(await getData(ADMIN, `/offers?status=${status}`, signal));
}

/** Adopt (copy into the platform library) or reject; a rejection needs its reason. */
export async function resolveSkillOffer(
  id: string,
  action: SkillOfferAction,
  reason?: string,
): Promise<{ skillId: string | null; offer: SkillOfferView }> {
  const body = reason && reason.trim().length > 0 ? { action, reason: reason.trim() } : { action };
  return readOfferOutcome(await sendData(ADMIN, `/offers/${enc(id)}`, 'POST', body));
}

export async function getSkillSettings(signal?: AbortSignal): Promise<SkillSettingsView> {
  return readSettings(await getData(ADMIN, '/settings', signal));
}

export async function putSkillSettings(
  patch: Partial<SkillConfigView>,
  signal?: AbortSignal,
): Promise<SkillSettingsView> {
  return readSettings(await sendData(ADMIN, '/settings', 'PUT', patch, signal));
}

/** `POST /dry-run`: what would ride along for one model, tier and sentence. */
export async function dryRunSkillSelection(
  input: { modelKey: string; tier: string; sentence: string; ownerUserId?: string | null },
  signal?: AbortSignal,
): Promise<SkillDryRunView> {
  return readDryRun(await sendData(ADMIN, '/dry-run', 'POST', input, signal));
}

export async function getSkillStats(
  days: SkillStatsDays = 7,
  signal?: AbortSignal,
): Promise<SkillStatsView> {
  return readStats(await getData(ADMIN, `/stats?days=${days}`, signal));
}

/** `GET /skills/export`: the platform pack, or the ids asked for. */
export async function exportAdminSkills(
  ids: readonly string[] = [],
  signal?: AbortSignal,
): Promise<BlobResponse> {
  const query = ids.length > 0 ? `?ids=${ids.map(enc).join(',')}` : '';
  return requestBlob(`${ADMIN.base}/export${query}`, { signal });
}

export async function importAdminSkills(
  pack: unknown,
  signal?: AbortSignal,
): Promise<SkillPackOutcome> {
  return readPackOutcome(await sendData(ADMIN, '/import', 'POST', pack, signal));
}

