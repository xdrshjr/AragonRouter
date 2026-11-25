import { ApiError } from '@/components/console/api';
import { localizeApiError } from '@/components/console/api-error-copy';
import type {
  SkillImportErrorCode,
  SkillRevisionActor,
  SkillScopeValue,
  SkillShareStateValue,
  SkillSourceValue,
  SkillStatusValue,
} from '@/components/console/api';
import {
  SKILL_ADMIN_TAB_IDS,
  SKILL_TAB_IDS,
  type SkillAdminTabId,
  type SkillSortValue,
  type SkillSourceFilter,
  type SkillStatusFilter,
  type SkillTabId,
} from '@/components/console/skills/skills-view';
import type { MessageKey, Translate } from '@/i18n/types';

/**
 * Every word the skill library says, as dictionary keys.
 *
 * Components never hold copy: a status, a source, a share state, a reason code, an import
 * error and a `SKILL_*` failure are all *codes* on the wire, and this module is the single
 * place that turns one into a `MessageKey`. `tests/ui/i18n-coverage.test.ts` fails if a key
 * exists without a reference, so each map below is also the proof that its keys are used.
 */

/** `draft` / `published` / `archived`. */
export const SKILL_STATUS_KEYS: Readonly<Record<SkillStatusValue, MessageKey>> = {
  draft: 'skill.status.draft',
  published: 'skill.status.published',
  archived: 'skill.status.archived',
};

/** `none` / `offered` / `adopted` / `rejected`. */
export const SKILL_SHARE_KEYS: Readonly<Record<SkillShareStateValue, MessageKey>> = {
  none: 'skill.share.none',
  offered: 'skill.share.offered',
  adopted: 'skill.share.adopted',
  rejected: 'skill.share.rejected',
};

/** Where a row came from. */
export const SKILL_SOURCE_KEYS: Readonly<Record<SkillSourceValue, MessageKey>> = {
  manual: 'skill.source.manual',
  upload: 'skill.source.upload',
  url: 'skill.source.url',
  bundle: 'skill.source.bundle',
  seed: 'skill.source.seed',
  adopted: 'skill.source.adopted',
};

/** `user` / `platform`. */
export const SKILL_SCOPE_KEYS: Readonly<Record<SkillScopeValue, MessageKey>> = {
  user: 'skill.scope.user',
  platform: 'skill.scope.platform',
};

/** The sort orders. */
export const SKILL_SORT_KEYS: Readonly<Record<SkillSortValue, MessageKey>> = {
  updated: 'skill.sort.updated',
  name: 'skill.sort.name',
  status: 'skill.sort.status',
  served: 'skill.sort.served',
};

/** The status filter's six choices. */
export const SKILL_STATUS_FILTER_KEYS: Readonly<Record<SkillStatusFilter, MessageKey>> = {
  all: 'skill.filter.statusAll',
  draft: 'skill.status.draft',
  published: 'skill.status.published',
  archived: 'skill.status.archived',
};

/** The source filter's four choices. */
export const SKILL_SOURCE_FILTER_KEYS: Readonly<Record<SkillSourceFilter, MessageKey>> = {
  all: 'skill.filter.sourceAll',
  mine: 'skill.filter.sourceMine',
  platform: 'skill.filter.sourcePlatform',
  offered: 'skill.filter.sourceOffered',
};

/** The drawer's seven tabs, in order; the labels are declared before the list that uses them. */
const SKILL_TAB_LABELS: Readonly<Record<SkillTabId, MessageKey>> = {
  overview: 'skill.tab.overview',
  content: 'skill.tab.content',
  files: 'skill.tab.files',
  versions: 'skill.tab.versions',
  scope: 'skill.tab.scope',
  stats: 'skill.tab.stats',
  efficacy: 'skill.tab.efficacy',
};

export const SKILL_TABS: readonly { value: SkillTabId; labelKey: MessageKey }[] =
  SKILL_TAB_IDS.map((value) => ({ value, labelKey: SKILL_TAB_LABELS[value] }));

/** The administrator surface's six tabs, in order. */
const SKILL_ADMIN_TAB_LABELS: Readonly<Record<SkillAdminTabId, MessageKey>> = {
  library: 'skill.admin.tab.library',
  offers: 'skill.admin.tab.offers',
  settings: 'skill.admin.tab.settings',
  dryRun: 'skill.admin.tab.dryRun',
  stats: 'skill.admin.tab.stats',
  efficacy: 'skill.admin.tab.efficacy',
};

export const SKILL_ADMIN_TABS: readonly { value: SkillAdminTabId; labelKey: MessageKey }[] =
  SKILL_ADMIN_TAB_IDS.map((value) => ({ value, labelKey: SKILL_ADMIN_TAB_LABELS[value] }));

/** Why a skill would not ride along. An unknown code keeps its own sentence, never a blank. */
const SKILL_REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  master_off: 'skill.reason.masterOff',
  status: 'skill.reason.status',
  disabled: 'skill.reason.disabled',
  model_scope: 'skill.reason.modelScope',
  tier: 'skill.reason.tier',
  not_relevant: 'skill.reason.notRelevant',
  budget: 'skill.reason.budget',
  owner: 'skill.reason.owner',
};

/** Why a web import failed. */
export const SKILL_IMPORT_ERROR_KEYS: Readonly<Record<SkillImportErrorCode, MessageKey>> = {
  url_rejected: 'skill.importError.urlRejected',
  fetch_failed: 'skill.importError.fetchFailed',
  fetch_too_large: 'skill.importError.fetchTooLarge',
  unsupported_content_type: 'skill.importError.unsupportedContentType',
  no_fast_model: 'skill.importError.noFastModel',
  model_failed: 'skill.importError.modelFailed',
  model_invalid_output: 'skill.importError.modelInvalidOutput',
  secret_detected: 'skill.importError.secretDetected',
  tag_rejected: 'skill.importError.tagRejected',
  timeout: 'skill.importError.timeout',
  interrupted: 'skill.importError.interrupted',
};

/** Who wrote a revision. */
export const SKILL_ACTOR_KEYS: Readonly<Record<SkillRevisionActor, MessageKey>> = {
  owner: 'skill.actor.owner',
  admin: 'skill.actor.admin',
  import: 'skill.actor.import',
  agent: 'skill.actor.agent',
  restore: 'skill.actor.restore',
};

/**
 * The failure codes of the skill surface (`skills/errors.ts` is the authority) and what the
 * operator can do about each one.
 */
const SKILL_FAILURE_KEYS: Readonly<Record<string, MessageKey>> = {
  SKILL_VALIDATION: 'skill.failure.validation',
  SKILL_TAG_REJECTED: 'skill.failure.tagRejected',
  SKILL_SECRET_DETECTED: 'skill.failure.secretDetected',
  SKILL_NOT_FOUND: 'skill.failure.notFound',
  SKILL_CONFLICT: 'skill.failure.conflict',
  SKILL_LIMIT_REACHED: 'skill.failure.limitReached',
  SKILL_PAYLOAD_TOO_LARGE: 'skill.failure.payloadTooLarge',
  SKILL_URL_REJECTED: 'skill.failure.urlRejected',
  SKILL_IMPORT_UNAVAILABLE: 'skill.failure.importUnavailable',
  SKILL_IMPORT_FAILED: 'skill.failure.importFailed',
  SKILL_DISABLED: 'skill.failure.disabled',
};

/**
 * The four in-process skip reasons the skill statistics page can attribute (R2 §4.4).
 *
 * They mirror `SKILL_SKIP_REASONS` on the server: the client only ever renders these, because
 * the other reasons belong to other features' gates.
 */
export const SKILL_SKIP_REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  skill_master_off: 'skill.stats.bySkipMasterOff',
  skill_user_off: 'skill.stats.bySkipUserOff',
  skill_header_off: 'skill.stats.bySkipHeaderOff',
  skill_error: 'skill.stats.bySkipError',
};

/** `ready` / `advisory` / `weak`: the three levels of the readiness checklist (spec E §4.3.1). */
export const READINESS_LEVEL_KEYS = {
  ready: 'skill.readiness.level.ready',
  advisory: 'skill.readiness.level.advisory',
  weak: 'skill.readiness.level.weak',
} as const satisfies Readonly<Record<string, MessageKey>>;

/** The six check ids, as sentences. An unknown id keeps its own name instead of a blank. */
const READINESS_CHECK_KEYS: Readonly<Record<string, MessageKey | undefined>> = {
  trigger: 'skill.readiness.check.trigger',
  steps: 'skill.readiness.check.steps',
  fits: 'skill.readiness.check.fits',
  tags: 'skill.readiness.check.tags',
  scope: 'skill.readiness.check.scope',
  compact: 'skill.readiness.check.compact',
};

/** The sentence for one readiness check. */
export function readinessCheckLabel(t: Translate, id: string): string {
  const key = READINESS_CHECK_KEYS[id];
  return key === undefined ? id : t(key);
}

/** The sentence for one skip reason; an unknown code keeps its own name instead of a blank. */
export function skipReasonLabel(t: Translate, reason: string, count: number): string {
  const key = SKILL_SKIP_REASON_KEYS[reason];
  return key ? t(key, { count }) : `${reason}: ${count}`;
}

/** The sentence for one reason code. */
export function reasonLabel(t: Translate, code: string): string {
  const key = SKILL_REASON_KEYS[code];
  return key ? t(key) : code;
}

/** The sentence for one import error code; `null` (still running) has no sentence. */
export function importErrorLabel(t: Translate, code: SkillImportErrorCode | null): string {
  return code === null ? '' : t(SKILL_IMPORT_ERROR_KEYS[code]);
}

/**
 * The sentence for a failed skill request.
 *
 * A `SKILL_*` code gets the operator's copy for that code; anything else keeps the
 * transport's own message (and the two fixed transport messages are localized first, exactly
 * like every other panel).
 */
export function describeSkillFailure(t: Translate, error: unknown): string {
  if (error instanceof ApiError) {
    const code = error.code;
    const key = code === null ? undefined : SKILL_FAILURE_KEYS[code];
    if (key) return t(key);
    if (error.details !== null) {
      const nested = error.details.code;
      const nestedKey = typeof nested === 'string' ? SKILL_FAILURE_KEYS[nested] : undefined;
      if (nestedKey) return t(nestedKey);
    }
    return localizeApiError(t, error.message);
  }
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  return t('skill.failure.generic');
}

/**
 * Which field the server blamed, when it blamed one.
 *
 * `SkillError.details.field` has always been on the wire (`errors.ts:41-43`); without this the
 * editor said "check the highlighted one" while highlighting nothing (R2 §4.1-6).
 */
export function skillFailureField(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.details === null) return null;
  const field = error.details.field;
  return typeof field === 'string' && field.length > 0 ? field : null;
}
