/**
 * Speech synthesis (spec §5.7.C): buffered into an asset, or streamed.
 *
 *  - `url` (the default, and what the Studio uses): collect every frame, store the audio as an
 *    asset and answer with a JSON envelope. Any failure is a normal JSON error.
 *  - `stream`: answer with the audio as it is produced. The response head is only sent once
 *    the first audio frame is in hand, so a failure *before* it is still a clean JSON error.
 *    After it, HTTP offers no way to report a problem except cutting the stream - and there is
 *    deliberately no `x-media-truncated` header (the head left before the first byte; lesson
 *    L-10). A caller that needs a definite error code and the full length uses `url`.
 *
 * The concurrency slot of a stream is held until the stream ends or the client goes away.
 */

import { getMediaTtsMaxChars } from '@/lib/env';
import type { SpeechInput, SpeechOutput } from '../adapters/types';
import { createSpeechFrameDecoder, type SpeechFrame } from '../adapters/ndjson';
import { getSpeechAdapter } from '../adapters/registry';
import { storeAssetFromBytes } from '../assets/store';
import { CapabilityRequestError, MediaValidationError } from '../errors';
import { failureLogFields, logMediaRequest } from '../logging';
import { quotaUnitsFor } from '../registry';
import type { MediaAssetRow, MediaCaller } from '../types';
import { assertCallerHasStorageRoom } from '../assets/storage-quota';
import { admit, isRefundableFailure, type Admission } from './admission';
import { runAttempts, type AttemptSuccess } from './attempt';
import { planCandidates, type CandidatePlan } from './candidates';
import { readOneOf, readRequiredText } from './fields';

export interface SpeechRequest {
  caller: MediaCaller;
  body: Record<string, unknown>;
  path: string;
  signal?: AbortSignal;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

export type SpeechResult =
  | { mode: 'url'; asset: MediaAssetRow; voice: string; durationMs: number | null }
  | { mode: 'stream'; response: Response };

type SpeechPlan = CandidatePlan<SpeechInput, SpeechOutput>;

interface SpeechContext {
  request: SpeechRequest;
  admission: Admission;
  plan: SpeechPlan;
  startedAt: number;
}

function validateText(body: Record<string, unknown>): string {
  const text = readRequiredText(body.text, 'text', Number.POSITIVE_INFINITY);
  if (text.length > getMediaTtsMaxChars()) {
    throw new MediaValidationError(
      `text is longer than ${getMediaTtsMaxChars()} characters`,
      'text_too_long',
      'text',
    );
  }
  return text;
}

interface SpeechLog {
  won?: AttemptSuccess<unknown>;
  model?: string;
  assetId?: string;
  failure?: unknown;
  /** Reason recorded on a row that is still a 200 (a truncated stream). */
  note?: string;
  stream?: boolean;
}

function logSpeech(context: Pick<SpeechContext, 'request' | 'startedAt'>, entry: SpeechLog): void {
  const { request, startedAt } = context;
  const { won } = entry;
  const failed = entry.failure === undefined ? undefined : failureLogFields(entry.failure);
  logMediaRequest({
    path: request.path,
    capability: 'tts',
    caller: request.caller,
    status: failed ? failed.status : 200,
    error: failed ? failed.error : (entry.note ?? null),
    latencyMs: (request.now ?? Date.now)() - startedAt,
    model: entry.model ?? null,
    upstream: won?.provider.name ?? null,
    providerId: won?.provider.id ?? null,
    credentialId: won?.credentialId ?? null,
    assetId: entry.assetId ?? null,
    stream: entry.stream === true,
    attempts: won?.providerAttempts ?? null,
    credentialAttempts: won?.credentialAttempts ?? null,
    egress: won?.egress ? { ...won.egress, attempts: won.nodeAttempts } : null,
  });
}

async function speakToAsset(context: SpeechContext): Promise<SpeechResult> {
  const { request, plan } = context;
  const won = await runAttempts<SpeechOutput>({
    candidates: plan.providers,
    call: plan.call,
    idempotent: false,
    signal: request.signal,
    now: request.now,
    fetchImpl: request.fetchImpl,
  });
  const input = plan.inputFor(won.provider);
  const audio = won.output?.audio;
  if (!audio) throw new CapabilityRequestError('invalid_provider_response', 'no audio returned');
  const asset = await storeAssetFromBytes(audio, {
    owner: {
      userId: request.caller.userId,
      apiKeyId: request.caller.apiKeyId,
      isAdmin: request.caller.isAdmin,
    },
    origin: 'generated',
    capabilityId: 'tts',
    providerId: won.provider.id,
    title: input.text.slice(0, 200),
    declaredMime: 'audio/mpeg',
    expectedKind: 'audio',
    now: (request.now ?? Date.now)(),
  });
  if (!asset) throw new CapabilityRequestError('invalid_provider_response', 'audio not stored');
  logSpeech(context, { won, model: input.voice, assetId: asset.id });
  return { mode: 'url', asset, voice: input.voice, durationMs: asset.duration_ms };
}

/**
 * Read frames until one carries audio; a failure frame or an empty body ends the attempt.
 * A failed attempt closes the upstream body: nobody will read the rest of it.
 */
async function readFirstAudio(
  reader: ReadableStreamDefaultReader<SpeechFrame>,
): Promise<Uint8Array> {
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        throw new CapabilityRequestError(
          'invalid_provider_response',
          'the upstream returned no audio',
        );
      }
      if (!value.isSuccess) {
        throw new CapabilityRequestError(
          'invalid_provider_response',
          `the upstream reported failure code ${value.code}`,
        );
      }
      if (value.audio) return value.audio;
    }
  } catch (error) {
    // Best effort: the connection must not stay open behind a call that already failed, and a
    // cancel that fails too must not replace the error the caller has to see.
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

/**
 * The tail of a stream: pass audio on, and finish exactly once however it ends.
 *
 * `pull` must hand over audio, close or error on every call: a frame without audio (the
 * closing frame, code 20000000) has nothing to enqueue, and returning then would leave the
 * consumer waiting for a pull that never comes - the stream, its log row and its slot hang.
 */
function pipeAudio(
  first: Uint8Array,
  reader: ReadableStreamDefaultReader<SpeechFrame>,
  finish: (note?: string) => void,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first);
    },
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            finish();
            return;
          }
          if (!value.isSuccess) {
            controller.error(new Error('the upstream failed mid-stream'));
            finish('stream_truncated');
            return;
          }
          if (value.audio) {
            controller.enqueue(value.audio);
            return;
          }
        }
      } catch (error) {
        controller.error(error);
        finish('stream_truncated');
      }
    },
    async cancel() {
      await reader.cancel().catch(() => undefined);
      finish('stream_truncated');
    },
  });
}

async function speakAsStream(context: SpeechContext): Promise<SpeechResult> {
  const { request, plan, admission } = context;
  const won = await runAttempts<SpeechOutput>({
    candidates: plan.providers,
    call: plan.call,
    idempotent: false,
    signal: request.signal,
    stream: true,
    now: request.now,
    fetchImpl: request.fetchImpl,
  });
  const body = won.response?.body;
  if (!body) throw new CapabilityRequestError('invalid_provider_response', 'no audio stream');
  const reader = body.pipeThrough(createSpeechFrameDecoder()).getReader();
  const first = await readFirstAudio(reader);
  const voice = plan.inputFor(won.provider).voice;
  let isFinished = false;
  const finish = (note?: string): void => {
    if (isFinished) return;
    isFinished = true;
    logSpeech(context, { won, model: voice, note, stream: true });
    admission.release();
  };
  const response = new Response(pipeAudio(first, reader, finish), {
    status: 200,
    headers: {
      'content-type': 'audio/mpeg',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
  return { mode: 'stream', response };
}

/**
 * Synthesise speech.
 *
 * @throws MediaError for a refusal (or `text_too_long` / `invalid_request` for a bad field)
 *   and the classified failure of the upstream; the quota is refunded unless the call may
 *   already have been billed (the caller hung up, or the outcome is unknown).
 */
export async function speak(request: SpeechRequest): Promise<SpeechResult> {
  const text = validateText(request.body);
  const mode = readOneOf(request.body.response, ['url', 'stream'] as const, 'response', 'url');
  const admission = admit(request.caller, 'tts', quotaUnitsFor('tts', { text }));
  const startedAt = (request.now ?? Date.now)();
  let isHandedOff = false;
  let hasPassedStorageCheck = false;
  try {
    // A stream writes no asset, so only a call that will store one needs room for it.
    if (mode === 'url') assertCallerHasStorageRoom(request.caller, startedAt);
    hasPassedStorageCheck = true;
    const plan = planCandidates({
      capabilityId: 'tts',
      raw: { ...request.body, text },
      now: startedAt,
      adapterFor: getSpeechAdapter,
    });
    const context: SpeechContext = { request, admission, plan, startedAt };
    const result = mode === 'stream' ? await speakAsStream(context) : await speakToAsset(context);
    isHandedOff = result.mode === 'stream';
    return result;
  } catch (error) {
    // Past the storage check the upstream may have delivered, so a full account that fails to
    // store the audio has still used the unit (see `isRefundableFailure`).
    if (isRefundableFailure(error, request.signal, hasPassedStorageCheck)) admission.refund();
    logSpeech({ request, startedAt }, { failure: error, stream: mode === 'stream' });
    throw error;
  } finally {
    // A stream keeps its slot until it ends; everything else lets go now.
    if (!isHandedOff) admission.release();
  }
}
