/**
 * Fixtures of the Studio tests.
 *
 * The `limits` blocks come from the REAL `limitsFor` of the media plane, so a form option the
 * server stops offering - or starts offering - changes what these tests render, and the model
 * table the video tests read is the one the adapter validates against (AC-3).
 */

import type {
  AssetDto,
  CapabilityClientDto,
  CapabilityId,
  JobDto,
  UnavailableReason,
} from '@/components/console/capability-types';
import { limitsFor, type ReadyProvider } from '@/lib/media/limits';

export const NOW = 1_700_000_000_000;

const PRESETS: Readonly<Record<CapabilityId, string>> = {
  ai_image: 'ark-seedream',
  ai_video: 'ark-seedance',
  tts: 'volcano-tts',
  image_search: 'unsplash',
  video_search: 'pexels',
  audio_search: 'freesound',
};

const KINDS: Readonly<Record<CapabilityId, CapabilityClientDto['kind']>> = {
  ai_image: 'generate',
  ai_video: 'async',
  tts: 'stream',
  image_search: 'search',
  video_search: 'search',
  audio_search: 'search',
};

const UNITS: Readonly<Record<CapabilityId, CapabilityClientDto['quota']['unit']>> = {
  ai_image: 'image',
  ai_video: 'video',
  tts: 'thousand_chars',
  image_search: 'search',
  video_search: 'search',
  audio_search: 'search',
};

export interface CapabilityFixtureOptions {
  available?: boolean;
  unavailableReason?: UnavailableReason | null;
  dailyLimit?: number;
  used?: number;
  /** Replace the upstream instances the limits are computed from. */
  providers?: ReadyProvider[];
}

/** A capability as `GET /api/v1/capabilities` returns it for a member. */
export function capabilityFixture(
  id: CapabilityId,
  options: CapabilityFixtureOptions = {},
): CapabilityClientDto {
  const dailyLimit = options.dailyLimit ?? 20;
  const used = options.used ?? 3;
  const available = options.available ?? true;
  const providers = options.providers ?? [{ preset: PRESETS[id], params: {} }];
  return {
    id,
    kind: KINDS[id],
    label: { en: id, zh: id },
    enabled: true,
    available,
    unavailableReason: available ? null : (options.unavailableReason ?? 'capability_not_configured'),
    limits: available ? limitsFor(id, providers) : {},
    quota: {
      unit: UNITS[id],
      dailyLimit,
      used,
      remaining: dailyLimit === 0 ? null : Math.max(0, dailyLimit - used),
      resetsAt: NOW + 3_600_000,
    },
  };
}

/** The six capabilities, all available. */
export function allCapabilities(): CapabilityClientDto[] {
  return (Object.keys(PRESETS) as CapabilityId[]).map((id) => capabilityFixture(id));
}

export function assetFixture(overrides: Partial<AssetDto> = {}): AssetDto {
  return {
    id: 'asset-1',
    kind: 'image',
    mime: 'image/png',
    bytes: 2048,
    width: 1024,
    height: 1024,
    durationMs: null,
    url: '/api/v1/media/assets/asset-1',
    title: 'A calm lake',
    origin: 'generated',
    createdAt: NOW - 60_000,
    expiresAt: NOW + 6 * 86_400_000,
    attribution: null,
    ...overrides,
  };
}

export function jobFixture(overrides: Partial<JobDto> = {}): JobDto {
  return {
    id: 'job-1',
    capability: 'ai_video',
    status: 'running',
    phase: 'generating',
    model: 'doubao-seedance-2-0-260128',
    params: {
      prompt: 'A fox runs through snow',
      promptChars: 23,
      duration: 5,
      resolution: '720p',
      aspectRatio: '16:9',
      mode: 'description',
    },
    error: null,
    asset: null,
    createdAt: NOW - 12_000,
    updatedAt: NOW,
    finishedAt: null,
    deadlineAt: NOW + 900_000,
    ...overrides,
  };
}

/**
 * Words a member must never read anywhere in the Studio (spec 3.4 / AC-28): upstream and
 * provider names, hosts, credential vocabulary.
 */
export const FORBIDDEN_STUDIO_TERMS: readonly RegExp[] = [
  /seedream|seedance|doubao|volc|bytedance|\bark\b/i,
  /unsplash|pexels|freesound/i,
  /api[_ -]?key|credential|authorization|bearer|secret/i,
  /airport|egress|base[_ ]?url|\bhost\b/i,
  /https?:\/\/[a-z0-9.-]+\.(?:com|net|org|cn|io)/i,
];
