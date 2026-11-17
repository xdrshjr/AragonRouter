import {
  JOB_STATUSES,
  type AssetAdminDto,
  type AssetDto,
  type AssetKind,
  type AssetOrigin,
  type AssetUsageDto,
  type Attribution,
  type JobCancelResult,
  type JobDto,
  type JobErrorCode,
  type JobOrigin,
  type JobParamsDto,
  type JobPhase,
  type PurgeReportDto,
  type QuotaOverrideDto,
} from '@/components/console/capability-types';
import { objectOf } from './airports-shapes';
import {
  oneOf,
  readCapabilityId,
  readNumber,
  readRecord,
  readRows,
  readText,
} from './capability-shapes';
import {
  protocolShapeError,
  readCount,
  readIdentifier,
  readOptionalCount,
  readOptionalText,
} from './shapes';

/**
 * Wire readers of the jobs, assets and quotas of the media plane (lesson L-2).
 *
 * The admin job view never carries a prompt, only its length (RV-24); these readers keep it
 * that way by having no field to put one in for the admin shape.
 */

const ASSET_KINDS: readonly AssetKind[] = ['image', 'video', 'audio'];
const ASSET_ORIGINS: readonly AssetOrigin[] = ['generated', 'ingest', 'admin_test'];
const JOB_PHASES: readonly JobPhase[] = ['queued', 'generating', 'downloading', 'ready'];
const JOB_ORIGINS: readonly JobOrigin[] = ['api', 'admin_test'];

function readAttribution(raw: unknown): Attribution | null {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const source = readOptionalText(record.source);
  if (source === null) return null;
  return { source, text: readText(record.text), url: readText(record.url) };
}

/** An asset as any surface returns it. */
export function normalizeAsset(raw: unknown): AssetDto {
  const record = objectOf(raw, 'asset');
  return {
    id: readIdentifier(record.id, 'asset'),
    kind: oneOf(record.kind, ASSET_KINDS) ?? 'image',
    mime: readText(record.mime),
    bytes: readCount(record.bytes),
    width: readOptionalCount(record.width),
    height: readOptionalCount(record.height),
    durationMs: readOptionalCount(record.durationMs),
    url: readText(record.url),
    title: readOptionalText(record.title),
    origin: oneOf(record.origin, ASSET_ORIGINS) ?? 'generated',
    createdAt: readCount(record.createdAt),
    expiresAt: readOptionalCount(record.expiresAt),
    attribution: readAttribution(record.attribution),
  };
}

/** A row of the admin asset table: the asset plus who owns it. */
export function normalizeAdminAsset(raw: unknown): AssetAdminDto {
  const record = objectOf(raw, 'asset');
  return {
    ...normalizeAsset(raw),
    userId: readOptionalText(record.userId),
    ownerApiKeyId: readOptionalText(record.ownerApiKeyId),
    capabilityId: readOptionalText(record.capabilityId),
    providerId: readOptionalText(record.providerId),
    deleted: record.deleted === true,
  };
}

const isAbsent = (value: unknown): boolean => value === null || value === undefined;

function readJobParams(raw: unknown): JobParamsDto {
  const record = readRecord(raw);
  const params: JobParamsDto = {
    promptChars: readCount(record.promptChars),
    duration: readOptionalCount(record.duration),
    resolution: readOptionalText(record.resolution),
    aspectRatio: readOptionalText(record.aspectRatio),
    mode: readOptionalText(record.mode),
  };
  if (typeof record.prompt === 'string') params.prompt = record.prompt;
  return params;
}

/**
 * The code of a failed job. A code this console has no sentence for is kept as sent (the copy
 * table then shows the raw token and the server message) rather than relabelled as another one.
 */
function readJobError(raw: unknown): JobDto['error'] {
  if (raw === null || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const code = readOptionalText(record.code);
  if (code === null) return null;
  return { code: code as JobErrorCode, message: readOptionalText(record.message) };
}

/** One video job (admin view: ownership fields, no prompt). */
export function normalizeJob(raw: unknown): JobDto {
  const record = objectOf(raw, 'job');
  const status = oneOf(record.status, JOB_STATUSES);
  if (status === null) throw protocolShapeError('job');
  const job: JobDto = {
    id: readIdentifier(record.id, 'job'),
    capability: readText(record.capability),
    status,
    phase: oneOf(record.phase, JOB_PHASES),
    model: readOptionalText(record.model),
    params: readJobParams(record.params),
    error: readJobError(record.error),
    asset: isAbsent(record.asset) ? null : normalizeAsset(record.asset),
    createdAt: readCount(record.createdAt),
    updatedAt: readCount(record.updatedAt),
    finishedAt: readOptionalCount(record.finishedAt),
    deadlineAt: readCount(record.deadlineAt),
  };
  if ('userId' in record) job.userId = readOptionalText(record.userId);
  if ('apiKeyId' in record) job.apiKeyId = readOptionalText(record.apiKeyId);
  if ('providerId' in record) job.providerId = readOptionalText(record.providerId);
  const origin = oneOf(record.origin, JOB_ORIGINS);
  if (origin !== null) job.origin = origin;
  return job;
}

/** The answer of a cancel: the job as stored and the warning that the upstream keeps billing. */
export function normalizeCancelResult(raw: unknown): JobCancelResult {
  const record = objectOf(raw, 'job cancel');
  return {
    job: normalizeJob(record.job),
    upstreamStillRunning: record.upstreamStillRunning !== false,
    notice: readOptionalText(record.notice),
  };
}

/** A per-account or per-key daily limit override. */
export function normalizeQuota(raw: unknown): QuotaOverrideDto {
  const record = objectOf(raw, 'quota');
  const scopeId = readIdentifier(record.scopeId, 'quota');
  return {
    scopeType: record.scopeType === 'key' ? 'key' : 'user',
    scopeId,
    scopeLabel: readOptionalText(record.scopeLabel) ?? scopeId,
    capabilityId: readCapabilityId(record.capabilityId, 'quota'),
    dailyLimit: readCount(record.dailyLimit),
    usedToday: readCount(record.usedToday),
  };
}

/** Total storage and the ten largest owners. */
export function normalizeUsage(raw: unknown): AssetUsageDto {
  const record = readRecord(raw);
  return {
    totalBytes: readCount(record.totalBytes),
    topUsers: readRows(record.topUsers).map((entry) => {
      const user = readRecord(entry);
      const userId = readText(user.userId);
      return {
        userId,
        label: readOptionalText(user.label) ?? userId,
        bytes: readNumber(user.bytes, 0),
      };
    }),
  };
}

/** What a purge removed (or, for a dry run, would remove). */
export function normalizePurgeReport(raw: unknown): PurgeReportDto {
  const record = objectOf(raw, 'purge report');
  return {
    softDeleted: readCount(record.softDeleted),
    rowsRemoved: readCount(record.rowsRemoved),
    filesRemoved: readCount(record.filesRemoved),
    bytesFreed: readCount(record.bytesFreed),
  };
}
