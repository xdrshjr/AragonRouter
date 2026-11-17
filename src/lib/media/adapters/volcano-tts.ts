/**
 * Volcano TTS V3 (HTTP chunked) speech synthesis (spec §4.3, `tts_service.py`).
 *
 * The request is a single JSON POST; the answer is a stream of NDJSON frames whose
 * base64 `data` slices concatenate into the audio. The output format is pinned to
 * mp3 / 24 kHz because that is the only combination the reference implementation proved
 * against the paid endpoint. The caller supplies the per-call `X-Api-Connect-Id`.
 */

import { authHeadersFor, requirePreset } from '../presets';
import { SPEECH_SPEED } from '../limits';
import { parseSpeechFrames } from './ndjson';
import type {
  AdapterContext,
  AdapterResponse,
  BuiltRequest,
  CapabilityAdapter,
  SpeechInput,
  SpeechOutput,
} from './types';
import {
  DEFAULT_TTS_RESOURCE_ID,
  DEFAULT_VOICE_BY_GENERATION,
  generationForResource,
  generationOfVoice,
  isValidVoiceId,
} from './volcano-tts-voices';
import {
  invalidRequest,
  invalidResponse,
  readOptionalNumberField,
  readTextField,
  requireBody,
} from './wire';
import type { JsonRecord } from './wire';

export const VOLCANO_TTS_PRESET_ID = 'volcano-tts';
export const VOLCANO_TTS_PATH = '/api/v3/tts/unidirectional';
export const SPEECH_AUDIO_FORMAT = 'mp3';
export const SPEECH_SAMPLE_RATE = 24_000;

/** The widest ratio the upstream's own validation accepts; the usable range is narrower. */
const ACCEPTED_SPEED = { min: 0.1, max: 3 } as const;
const SPEECH_RATE = { min: -50, max: 100 } as const;
const UID_LENGTH = 8;

/**
 * The upstream's `speech_rate` for a speed ratio: `round((ratio - 1) * 100)` clamped to
 * [-50, 100]. Adding zero turns the `-0` that rounding can produce into `0`.
 */
export function toSpeechRate(speedRatio: number): number {
  const rate = Math.round((speedRatio - 1) * 100) + 0;
  return Math.max(SPEECH_RATE.min, Math.min(SPEECH_RATE.max, rate));
}

function concatBytes(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  const joined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.length;
  }
  return joined;
}

/**
 * Decode a whole buffered answer into audio.
 *
 * @throws AdapterContractError (`invalid_provider_response`) on a malformed frame, a failure
 *   code, or an answer that adds up to no audio at all
 */
export function decodeSpeechFrames(text: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (const frame of parseSpeechFrames(text)) {
    if (!frame.isSuccess) throw invalidResponse(`the upstream reported failure code ${frame.code}`);
    if (frame.audio === null) continue;
    chunks.push(frame.audio);
    total += frame.audio.length;
  }
  if (total === 0) throw invalidResponse('the upstream returned no audio');
  return concatBytes(chunks, total);
}

function resourceIdOf(params: Readonly<Record<string, unknown>>): string {
  const configured = params.resourceId;
  return typeof configured === 'string' && configured.length > 0
    ? configured
    : DEFAULT_TTS_RESOURCE_ID;
}

function defaultVoiceOf(params: Readonly<Record<string, unknown>>): string {
  const configured = params.defaultVoice;
  if (typeof configured === 'string' && configured.length > 0) return configured;
  return DEFAULT_VOICE_BY_GENERATION[generationForResource(resourceIdOf(params))];
}

function readSpeed(body: JsonRecord): number {
  const requested = readOptionalNumberField(body, 'speed', ACCEPTED_SPEED);
  const speed = requested ?? SPEECH_SPEED.default;
  return Math.max(SPEECH_SPEED.min, Math.min(SPEECH_SPEED.max, speed));
}

function normalizeSpeechRequest(raw: unknown, ctx: AdapterContext): SpeechInput {
  const body = requireBody(raw);
  const voice = readTextField(body, 'voice', { maxLength: 128, required: false });
  const chosen = voice ?? defaultVoiceOf(ctx.params);
  if (!isValidVoiceId(chosen)) throw invalidRequest('voice has an unsupported format', 'voice');
  return {
    // No upper bound here: the gateway enforces MEDIA_TTS_MAX_CHARS and answers text_too_long.
    text: readTextField(body, 'text', { maxLength: Number.POSITIVE_INFINITY, required: true }),
    voice: chosen,
    speed: readSpeed(body),
  };
}

/**
 * A voice of a known generation only works on a resource of that generation; one whose
 * generation cannot be told (a voice the upstream added after this table) is let through
 * and the upstream gets the final say.
 */
function supportsSpeech(input: SpeechInput, ctx: AdapterContext): boolean {
  const voiceGeneration = generationOfVoice(input.voice);
  const resourceGeneration = generationForResource(resourceIdOf(ctx.params));
  return voiceGeneration === null || voiceGeneration === resourceGeneration;
}

function buildSpeechRequest(input: SpeechInput, ctx: AdapterContext): BuiltRequest {
  if (!ctx.connectId) throw new Error('the speech adapter needs a connectId in its context');
  const preset = requirePreset(VOLCANO_TTS_PRESET_ID);
  const body = {
    // Derived from the connect id so the vendor sees a stable-per-call, anonymous user.
    user: { uid: `user_${ctx.connectId.replace(/-/g, '').slice(0, UID_LENGTH)}` },
    req_params: {
      text: input.text,
      speaker: input.voice,
      audio_params: {
        format: SPEECH_AUDIO_FORMAT,
        sample_rate: SPEECH_SAMPLE_RATE,
        speech_rate: toSpeechRate(input.speed),
      },
    },
  };
  return {
    method: 'POST',
    path: VOLCANO_TTS_PATH,
    headers: {
      ...authHeadersFor(preset, ctx.secret, ctx.params),
      'X-Api-Connect-Id': ctx.connectId,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  };
}

export const volcanoTtsAdapter: CapabilityAdapter<SpeechInput, SpeechOutput> = {
  presetId: VOLCANO_TTS_PRESET_ID,
  normalize: normalizeSpeechRequest,
  supports: supportsSpeech,
  buildRequest: buildSpeechRequest,
  interpretResponse(res: AdapterResponse): SpeechOutput {
    return { audio: decodeSpeechFrames(res.body) };
  },
};
