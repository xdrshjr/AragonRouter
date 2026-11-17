/**
 * The capability registry (spec §5.5): what the six capabilities are, in code.
 *
 * Administrators can switch a capability on or off, set its quota and its tier grants, but
 * not invent one, so the list is a constant. The display name is *not* stored anywhere: it is
 * resolved from `labelKey` through the dictionary, so the English console never shows a
 * Chinese name (lesson L-13).
 */

import type { CapabilityId, CapabilityKind, QuotaUnit } from './types';
import { CAPABILITY_IDS } from './types';

export interface CapabilityDefinition {
  id: CapabilityId;
  kind: CapabilityKind;
  quotaUnit: QuotaUnit;
  /** Factory default of the per-account daily quota. A new gateway should not be free money. */
  defaultDailyLimit: number;
  /** Suffix of the `capability.name.*` dictionary key. */
  labelKey: string;
  /**
   * Plain names for API consumers that have no dictionary (`GET /api/v1/capabilities`). The
   * console never reads these: it resolves `labelKey`, so each locale shows its own name.
   */
  label: { en: string; zh: string };
  /** Position in the matrix and in the seed. */
  sortOrder: number;
}

export const CAPABILITY_REGISTRY: Readonly<Record<CapabilityId, CapabilityDefinition>> = {
  ai_image: {
    id: 'ai_image',
    kind: 'generate',
    quotaUnit: 'image',
    defaultDailyLimit: 20,
    labelKey: 'aiImage',
    label: { en: 'AI image', zh: 'AI 图片生成' },
    sortOrder: 10,
  },
  ai_video: {
    id: 'ai_video',
    kind: 'async',
    quotaUnit: 'video',
    defaultDailyLimit: 5,
    labelKey: 'aiVideo',
    label: { en: 'AI video', zh: 'AI 视频生成' },
    sortOrder: 20,
  },
  tts: {
    id: 'tts',
    kind: 'stream',
    quotaUnit: 'thousand_chars',
    defaultDailyLimit: 50,
    labelKey: 'tts',
    label: { en: 'Speech synthesis', zh: '语音合成' },
    sortOrder: 30,
  },
  image_search: {
    id: 'image_search',
    kind: 'search',
    quotaUnit: 'search',
    defaultDailyLimit: 200,
    labelKey: 'imageSearch',
    label: { en: 'Image search', zh: '图片检索' },
    sortOrder: 40,
  },
  video_search: {
    id: 'video_search',
    kind: 'search',
    quotaUnit: 'search',
    defaultDailyLimit: 200,
    labelKey: 'videoSearch',
    label: { en: 'Video search', zh: '视频检索' },
    sortOrder: 50,
  },
  audio_search: {
    id: 'audio_search',
    kind: 'search',
    quotaUnit: 'search',
    defaultDailyLimit: 200,
    labelKey: 'audioSearch',
    label: { en: 'Sound library', zh: '音效库' },
    sortOrder: 60,
  },
};

/** Registry entries in seed / display order. */
export function listCapabilityDefinitions(): CapabilityDefinition[] {
  return CAPABILITY_IDS.map((id) => CAPABILITY_REGISTRY[id]);
}

export function getCapabilityDefinition(id: CapabilityId): CapabilityDefinition {
  return CAPABILITY_REGISTRY[id];
}

/** Characters one `thousand_chars` unit covers. */
export const TTS_CHARS_PER_UNIT = 1000;

/** What a request counts against the quota, in the capability's own unit (never below 1). */
export interface QuotaInput {
  /** `ai_image`: how many images were asked for. */
  count?: number;
  /** `tts`: the text that will be synthesised. */
  text?: string;
}

export function quotaUnitsFor(capabilityId: CapabilityId, input: QuotaInput = {}): number {
  switch (capabilityId) {
    case 'ai_image':
      return Math.max(1, Math.trunc(input.count ?? 1));
    case 'tts':
      return Math.max(1, Math.ceil((input.text?.length ?? 0) / TTS_CHARS_PER_UNIT));
    default:
      return 1;
  }
}
