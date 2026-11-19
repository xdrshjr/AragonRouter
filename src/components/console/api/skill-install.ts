import { ApiError, meRequest, unwrapData, type AdminRequestOptions } from './transport';
import { INSTALL_ID_PATTERN, INSTALL_STATES, INSTALL_TARGETS, INSTALL_TICKET_PATTERN,
  type InstallInput, type InstallSummary, type IssuedInstallation }
  from '@/shared/skill-install/types';
import { normalizeDocOrigin } from '@/shared/api-docs/install-command';

function invalid(): never { throw new ApiError('Invalid installation response', 0, 'protocol'); }
function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join() !== keys.sort().join()) return invalid();
  return value as Record<string, unknown>;
}
function date(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

/** Closed DTO parsing prevents a server regression from feeding credentials into the UI. */
export function parseInstallSummary(value: unknown): InstallSummary {
  const row = record(value, ['id','target','locale','baseUrl','name','status','serverNow',
    'createdAt','expiresAt','claimedAt','confirmedAt','key']);
  if (!INSTALL_ID_PATTERN.test(String(row.id))
    || !INSTALL_TARGETS.includes(row.target as InstallInput['target'])
    || !['en','zh-CN'].includes(String(row.locale))
    || !INSTALL_STATES.includes(row.status as InstallSummary['status'])
    || typeof row.name !== 'string' || row.name.length < 1 || row.name.length > 64
    || !['createdAt','expiresAt','serverNow'].every((key) => date(row[key]))
    || !['claimedAt','confirmedAt'].every((key) => row[key] === null || date(row[key]))) invalid();
  try { if (normalizeDocOrigin(String(row.baseUrl)) !== row.baseUrl) invalid(); }
  catch { invalid(); }
  if (row.key !== null) {
    const key = record(row.key, ['id','prefix','revokedAt']);
    if (!INSTALL_ID_PATTERN.test(String(key.id)) || !/^ar-[a-f0-9]{7}$/.test(String(key.prefix))
      || (key.revokedAt !== null && !date(key.revokedAt))) invalid();
  }
  return row as unknown as InstallSummary;
}

async function request(path = '', options: AdminRequestOptions = {}): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (options.signal?.aborted) abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 10_000);
  try { return unwrapData(await meRequest('/skill-installs' + path,
    { ...options, signal: controller.signal })); }
  finally { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); }
}

export async function listSkillInstallations(signal?: AbortSignal): Promise<InstallSummary[]> {
  const value = await request('', { signal });
  if (!Array.isArray(value) || value.length > 20) invalid();
  return value.map(parseInstallSummary);
}

export async function createSkillInstallation(
  input: InstallInput, signal?: AbortSignal,
): Promise<IssuedInstallation> {
  const value = record(await request('', { method: 'POST', body: input, signal }),
    ['installation','ticket']);
  if (!INSTALL_TICKET_PATTERN.test(String(value.ticket))) invalid();
  const installation = parseInstallSummary(value.installation);
  if (String(value.ticket).slice(0,32) !== installation.id) invalid();
  return { installation, ticket: value.ticket as string };
}

export async function getSkillInstallation(
  id: string, signal?: AbortSignal,
): Promise<InstallSummary> {
  if (!INSTALL_ID_PATTERN.test(id)) invalid();
  return parseInstallSummary(await request('/' + id, { signal }));
}

export async function revokeSkillInstallation(id: string, signal?: AbortSignal): Promise<void> {
  if (!INSTALL_ID_PATTERN.test(id)) invalid();
  const value = record(await request('/' + id, { method: 'DELETE', signal }), ['ok']);
  if (value.ok !== true) invalid();
}
