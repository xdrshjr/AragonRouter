/**
 * Saving a search result into "my assets" (spec §5.8.3).
 *
 * Ingest is *not* a general downloader: that would make the gateway a free proxy and storage
 * for any URL. The source host must belong to an enabled search upstream's catalogue CDN, the
 * client's URL is held to the strict SSRF rules unconditionally (the private-upstream switch
 * is for operators, never for clients), and the optional `downloadLocation` ping - which sends
 * the upstream's own key - may only go to that upstream's own origin (RV-1, a credential
 * exfiltration bug otherwise).
 */

import { isMediaPrivateUpstreamAllowed } from '@/lib/env';
import { resolveEgressPlan } from '@/lib/egress/binding';
import {
  assertDownloadLocationAllowed,
  fetchWithGuard,
  hostMatchesSuffixes,
  validateRemoteUrl,
} from '../adapters/url-guard';
import { storeAssetFromRemote } from '../assets/store';
import { openCapabilityCredential } from '../credentials/repository';
import { selectCapabilityCredentialOrder } from '../credentials/selection';
import { MediaValidationError } from '../errors';
import { failureDetailField, failureLogFields, logMediaRequest } from '../logging';
import { authHeadersFor, getPreset } from '../presets';
import { listEnabledProviders, parseProviderParams } from '../providers/repository';
import type {
  Attribution,
  CapabilityId,
  CapabilityProviderRow,
  MediaAssetRow,
  MediaCaller,
  ProviderPreset,
} from '../types';
import { admit } from './admission';
import { readRequiredText } from './fields';

const SEARCH_CAPABILITIES: readonly CapabilityId[] = [
  'image_search',
  'video_search',
  'audio_search',
];
const ATTRIBUTION_TEXT_MAX = 200;
const ATTRIBUTION_URL_MAX = 512;
/**
 * The ping only satisfies a courtesy clause of the upstream's terms and the response waits
 * for it, so it gets a short leash instead of the upstream's full call timeout.
 */
const DOWNLOAD_PING_TIMEOUT_MS = 5_000;

export interface IngestRequest {
  caller: MediaCaller;
  body: Record<string, unknown>;
  path: string;
  signal?: AbortSignal;
  now?: () => number;
  fetchImpl?: typeof fetch;
  lookup?: Parameters<typeof fetchWithGuard>[1]['lookup'];
}

interface Source {
  provider: CapabilityProviderRow;
  preset: ProviderPreset;
}

/** The first enabled search upstream whose catalogue CDN hosts this URL. */
function findSource(host: string): Source | null {
  for (const capabilityId of SEARCH_CAPABILITIES) {
    for (const provider of listEnabledProviders(capabilityId)) {
      const preset = getPreset(provider.preset);
      if (preset && hostMatchesSuffixes(host, preset.assetHostSuffixes)) {
        return { provider, preset };
      }
    }
  }
  return null;
}

/* eslint-disable-next-line no-control-regex -- stripping control characters is the point */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * The credit line to store, from the client's `attribution` and the matched upstream.
 *
 * Only `text` and `url` are taken from the client, bounded and checked; `source` is derived
 * from the preset, never from the request. A bad value is a 400, not silently dropped: a
 * `javascript:` URL here would become a stored XSS for the administrator (RV-12).
 */
function readAttribution(raw: unknown, preset: ProviderPreset): Attribution {
  const credit: Attribution = { source: preset.id, text: '', url: '' };
  if (raw === undefined || raw === null) return credit;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new MediaValidationError('must be an object', 'invalid_request', 'attribution');
  }
  const { text, url } = raw as { text?: unknown; url?: unknown };
  if (text !== undefined) {
    if (typeof text !== 'string') {
      throw new MediaValidationError('text must be a string', 'invalid_request', 'attribution');
    }
    credit.text = text.replace(CONTROL_CHARACTERS, '').trim().slice(0, ATTRIBUTION_TEXT_MAX);
  }
  if (url !== undefined) {
    if (typeof url !== 'string' || url.length > ATTRIBUTION_URL_MAX || !isHttpUrl(url)) {
      throw new MediaValidationError(
        'url must be an http(s) URL',
        'invalid_request',
        'attribution',
      );
    }
    credit.url = url;
  }
  return credit;
}

/** Validate the optional ToS ping target before anything is downloaded or any key is used. */
function readDownloadLocation(raw: unknown, source: Source): URL | null {
  const pattern = source.preset.downloadLocationPath;
  // Presets that declare no ping path ignore the field entirely.
  if (raw === undefined || raw === null || !pattern) return null;
  if (typeof raw !== 'string') {
    throw new MediaValidationError('must be a string', 'invalid_request', 'downloadLocation');
  }
  return assertDownloadLocationAllowed(raw, {
    baseUrl: source.provider.base_url,
    pathPattern: pattern,
  });
}

/** Best-effort ToS ping: it carries the upstream key, so it goes same-origin or nowhere. */
async function pingDownloadLocation(
  target: URL,
  source: Source,
  request: IngestRequest,
): Promise<void> {
  const { provider, preset } = source;
  const now = (request.now ?? Date.now)();
  try {
    const credentialId = selectCapabilityCredentialOrder(provider.id, now)[0]?.id;
    if (!credentialId) return;
    const secret = openCapabilityCredential(credentialId);
    const { response } = await fetchWithGuard(target.toString(), {
      plan: resolveEgressPlan({ kind: 'capability', id: provider.id }, now),
      allowPrivate: isMediaPrivateUpstreamAllowed(),
      source: 'client',
      field: 'downloadLocation',
      headers: authHeadersFor(preset, secret, parseProviderParams(provider)),
      timeoutMs: Math.min(provider.timeout_ms, DOWNLOAD_PING_TIMEOUT_MS),
      signal: request.signal,
      maxRedirects: 0,
      fetchImpl: request.fetchImpl,
      lookup: request.lookup,
    });
    await response.body?.cancel();
  } catch (error) {
    // The ping only satisfies a courtesy clause of the upstream's terms; it never fails ingest.
    const reason = error instanceof Error ? error.message : error;
    console.warn('[media] download-location ping failed:', reason);
  }
}

interface IngestLog {
  request: IngestRequest;
  source: Source;
  startedAt: number;
  /** Units the save used up once its refund, if any, was made. */
  units: number;
  asset?: MediaAssetRow;
  failure?: unknown;
}

function logIngest(entry: IngestLog): void {
  const { request, source, asset } = entry;
  const failed = entry.failure === undefined ? undefined : failureLogFields(entry.failure);
  logMediaRequest({
    path: request.path,
    capability: source.provider.capability_id,
    caller: request.caller,
    status: failed ? failed.status : 201,
    error: failed ? failed.error : null,
    // The transport sentence behind the failure that dead-ends `submission_unknown` on video.
    errorDetail: failureDetailField(entry.failure),
    latencyMs: (request.now ?? Date.now)() - entry.startedAt,
    upstream: source.provider.name,
    providerId: source.provider.id,
    assetId: asset?.id ?? null,
    units: entry.units,
  });
}

/**
 * Save a catalogue file into the caller's assets.
 *
 * @throws MediaValidationError for a bad field or a source outside the allowed CDNs,
 *   MediaError for a refusal or a storage quota, and the asset store's download errors.
 */
export async function ingestAsset(request: IngestRequest): Promise<MediaAssetRow> {
  const { caller, body } = request;
  const sourceUrl = readRequiredText(body.sourceUrl, 'sourceUrl', 2048);
  // The client's URL is never allowed to be private, whatever the operator switch says.
  const url = validateRemoteUrl(sourceUrl, {
    allowPrivate: false,
    source: 'client',
    field: 'sourceUrl',
  });
  const source = findSource(url.hostname);
  if (!source) {
    throw new MediaValidationError(
      'sourceUrl is not hosted by an enabled media source',
      'invalid_request',
      'sourceUrl',
    );
  }
  const attribution = readAttribution(body.attribution, source.preset);
  const downloadLocation = readDownloadLocation(body.downloadLocation, source);
  // A save downloads and stores a file like a generation does, so it shares that budget: one
  // caller's total of downloads plus generations stays under a single limit (spec 16, RT-6).
  const admission = admit(caller, source.provider.capability_id, 1, { slot: 'generate' });
  const startedAt = (request.now ?? Date.now)();
  try {
    const asset = await storeAssetFromRemote({
      url: url.toString(),
      plan: resolveEgressPlan({ kind: 'capability', id: source.provider.id }, startedAt),
      allowPrivate: false,
      source: 'client',
      timeoutMs: source.provider.timeout_ms,
      signal: request.signal,
      owner: { userId: caller.userId, apiKeyId: caller.apiKeyId, isAdmin: caller.isAdmin },
      origin: 'ingest',
      capabilityId: source.provider.capability_id,
      providerId: source.provider.id,
      title: attribution.text || undefined,
      attribution,
      now: startedAt,
      fetchImpl: request.fetchImpl,
      lookup: request.lookup,
    });
    if (!asset) throw new MediaValidationError('the file could not be stored');
    logIngest({ request, source, startedAt, units: admission.consumedUnits(), asset });
    if (downloadLocation) await pingDownloadLocation(downloadLocation, source, request);
    return asset;
  } catch (error) {
    admission.refund();
    const units = admission.consumedUnits();
    logIngest({ request, source, startedAt, units, failure: error });
    throw error;
  } finally {
    admission.release();
  }
}
