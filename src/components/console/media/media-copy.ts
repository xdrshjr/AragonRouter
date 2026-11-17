/**
 * Which dictionary key names each value the limits can hand the Studio: a search filter value, a
 * capability, a job status or phase, a video mode.
 *
 * The enumerations themselves come from `limits` (the client never hard-codes a size or a
 * voice); only their *names* live here, because a name is copy and copy is translated. A value
 * this table does not know - a new colour the server started offering - is shown as its raw
 * value instead of being dropped, so the form keeps working until the dictionary catches up.
 */

import type {
  CapabilityId,
  JobPhase,
  JobStatus,
  QuotaUnit,
  UnavailableReason,
} from '@/components/console/capability-types';
import type { FilterGroup } from '@/components/console/media/studio-forms';
import type { VideoMode } from '@/components/console/media/studio-limits';
import type { MessageKey, Translate } from '@/i18n/types';

const FILTER_VALUE_KEYS: Readonly<Record<string, MessageKey>> = {
  landscape: 'media.filter.landscape',
  portrait: 'media.filter.portrait',
  squarish: 'media.filter.squarish',
  mixed: 'media.filter.mixed',
  relevant: 'media.filter.relevant',
  latest: 'media.filter.latest',
  black_and_white: 'media.filter.blackAndWhite',
  black: 'media.filter.black',
  white: 'media.filter.white',
  yellow: 'media.filter.yellow',
  orange: 'media.filter.orange',
  red: 'media.filter.red',
  purple: 'media.filter.purple',
  magenta: 'media.filter.magenta',
  green: 'media.filter.green',
  teal: 'media.filter.teal',
  blue: 'media.filter.blue',
  music: 'media.filter.music',
  'sound-effect': 'media.filter.soundEffect',
  speech: 'media.filter.speech',
  ambient: 'media.filter.ambient',
  nature: 'media.filter.nature',
  score: 'media.filter.score',
  downloads_desc: 'media.filter.downloadsDesc',
  rating_desc: 'media.filter.ratingDesc',
  created_desc: 'media.filter.createdDesc',
  created_asc: 'media.filter.createdAsc',
  duration_asc: 'media.filter.durationAsc',
  duration_desc: 'media.filter.durationDesc',
  under10: 'media.filter.under10',
  to60: 'media.filter.to60',
  to300: 'media.filter.to300',
  over300: 'media.filter.over300',
};

/** The label of a filter value, or the value itself when the dictionary has no name for it. */
export function filterValueLabel(t: Translate, value: string): string {
  const key = FILTER_VALUE_KEYS[value];
  return key === undefined ? value : t(key);
}

/** The heading of each filter group. */
export const FILTER_GROUP_KEYS: Readonly<Record<FilterGroup, MessageKey>> = {
  orientation: 'media.search.groupOrientation',
  color: 'media.search.groupColor',
  orderBy: 'media.search.groupOrderBy',
  audioType: 'media.search.groupAudioType',
  sort: 'media.search.groupSort',
  duration: 'media.search.groupDuration',
};

/** Capability display names; the server's own label is not used (it is not translated). */
export const CAPABILITY_NAME_KEYS: Readonly<Record<CapabilityId, MessageKey>> = {
  ai_image: 'media.cap.aiImage',
  ai_video: 'media.cap.aiVideo',
  tts: 'media.cap.tts',
  image_search: 'media.cap.imageSearch',
  video_search: 'media.cap.videoSearch',
  audio_search: 'media.cap.audioSearch',
};

/** The name of a capability id, or the id itself for one this console does not know. */
export function capabilityName(t: Translate, id: string): string {
  const key = (CAPABILITY_NAME_KEYS as Readonly<Record<string, MessageKey | undefined>>)[id];
  return key === undefined ? id : t(key);
}

export const QUOTA_UNIT_KEYS: Readonly<Record<QuotaUnit, MessageKey>> = {
  image: 'media.quota.unitImage',
  video: 'media.quota.unitVideo',
  thousand_chars: 'media.quota.unitThousandChars',
  search: 'media.quota.unitSearch',
};

export const JOB_STATUS_KEYS: Readonly<Record<JobStatus, MessageKey>> = {
  queued: 'media.job.statusQueued',
  running: 'media.job.statusRunning',
  succeeded: 'media.job.statusSucceeded',
  failed: 'media.job.statusFailed',
  expired: 'media.job.statusExpired',
  cancelled: 'media.job.statusCancelled',
};

export const JOB_PHASE_KEYS: Readonly<Record<JobPhase, MessageKey>> = {
  queued: 'media.job.phaseQueued',
  generating: 'media.job.phaseGenerating',
  downloading: 'media.job.phaseDownloading',
  ready: 'media.job.phaseReady',
};

export const VIDEO_MODE_KEYS: Readonly<Record<VideoMode, MessageKey>> = {
  description: 'media.video.modeDescription',
  keyframe: 'media.video.modeKeyframe',
  reference: 'media.video.modeReference',
};

export const VIDEO_MODE_HINT_KEYS: Readonly<Record<VideoMode, MessageKey>> = {
  description: 'media.video.modeDescriptionHint',
  keyframe: 'media.video.modeKeyframeHint',
  reference: 'media.video.modeReferenceHint',
};

/** Title and body of the notice for each reason a capability cannot be used. */
export const UNAVAILABLE_COPY_KEYS: Readonly<
  Record<UnavailableReason, { title: MessageKey; body: MessageKey }>
> = {
  capability_disabled: {
    title: 'media.unavailable.disabledTitle',
    body: 'media.unavailable.disabledBody',
  },
  tier_denied: {
    title: 'media.unavailable.tierDeniedTitle',
    body: 'media.unavailable.tierDeniedBody',
  },
  capability_not_configured: {
    title: 'media.unavailable.notConfiguredTitle',
    body: 'media.unavailable.notConfiguredBody',
  },
};
