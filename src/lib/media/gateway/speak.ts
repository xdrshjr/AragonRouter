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
 * The concurrency slot of a stream is held until the stream ends, the client goes away or the
 * budget of `TTS_STREAM_BUDGET_MS` is spent - the first audio frame included.
 */

import { getMediaTtsMaxChars } from '@/lib/env';
import type { SpeechInput, SpeechOutput } from '../adapters/types';
import { createSpeechFrameDecoder, type SpeechFrame } from '../adapters/ndjson';
import { getSpeechAdapter } from '../adapters/registry';
import { storeAssetFromBytes } from '../assets/store';
import { CapabilityRequestError, MediaValidationError } from '../errors';
import { failureDetailField, failureLogFields, logMediaRequest } from '../logging';
import { quotaUnitsFor } from '../registry';
import type { MediaAssetRow, MediaCaller } from '../types';
import { assertCallerHasStorageRoom } from '../assets/storage-quota';
import { admit, isRefundableFailure, type Admission } from './admission';
import { runAttempts, type AttemptSuccess } from './attempt';
import { planCandidates, type CandidatePlan } from './candidates';
import { readOneOf, readRequiredText } from './fields';

/**
 * How long a streamed response may run in total. A buffered (`url`) call is bounded by the
 * upstream's own timeout; a stream is not, once its head is out, so it gets a ceiling of its
 * own that is far above any single synthesis (a 10 000 character text is a few minutes).
 */
export const TTS_STREAM_BUDGET_MS = 300_000;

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

function logSpeech(
  context: Pick<SpeechContext, 'request' | 'startedAt' | 'admission'>,
  entry: SpeechLog,
): void {
  const { request, startedAt, admission } = context;
  const { won } = entry;
  const failed = entry.failure === undefined ? undefined : failureLogFields(entry.failure);
  logMediaRequest({
    path: request.path,
    capability: 'tts',
    caller: request.caller,
    status: failed ? failed.status : 200,
    error: failed ? failed.error : (entry.note ?? null),
    // The transport sentence behind the failure that dead-ends `submission_unknown` on video.
    errorDetail: failureDetailField(entry.failure),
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
    units: admission.consumedUnits(),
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

/** What bounds a streamed call from the moment its upstream has answered. */
interface StreamGuard {
  /** The caller's own signal: the request was aborted, so nobody is listening any more. */
  signal?: AbortSignal;
  /** Total time the call may run, from the upstream's answer to the last audio. */
  budgetMs: number;
}

/** Ends a streamed call early when its budget is spent or its caller is gone. */
interface StreamWatch {
  /** Start the budget and listen for the abort. Called once, before the first frame is read. */
  start: () => void;
  /** The stream exists now: from here a cut errors it instead of failing the call. */
  attach: (controller: ReadableStreamDefaultController<Uint8Array>) => void;
  /** Stop watching without touching the log row or the slot (the call failed on its own). */
  stop: () => void;
  /** Stop watching and finish the stream's log row and slot (`finish` runs only once). */
  end: (note?: string) => void;
  isCut: () => boolean;
  /** Why the watch cut the call; only meaningful once `isCut` is true. */
  cutError: () => CapabilityRequestError;
}

/**
 * The watch of one streamed call.
 *
 * It has to be running while the first audio frame is awaited too. On the tunnelled path the
 * response head is already out by then and the dialer has let go of the caller's signal and of
 * its own timeout, so an upstream that trickles half a frame would hold the caller's
 * concurrency slot for good; on the direct path `fetch` still holds the signal and the watch
 * is the backstop that also bounds the whole call.
 * Before the stream exists a cut only cancels the reader; the read that is waiting then ends
 * and the caller of `readFirstAudio` asks `cutError` why.
 */
function watchStream(
  reader: ReadableStreamDefaultReader<SpeechFrame>,
  finish: (note?: string) => void,
  guard: StreamGuard,
): StreamWatch {
  let budgetTimer: ReturnType<typeof setTimeout> | undefined;
  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let cause: CapabilityRequestError | undefined;

  function stop(): void {
    clearTimeout(budgetTimer);
    guard.signal?.removeEventListener('abort', cutOnAbort);
  }

  function end(note?: string): void {
    stop();
    finish(note);
  }

  function cutShort(reason: CapabilityRequestError): void {
    if (cause !== undefined) return;
    cause = reason;
    void reader.cancel().catch(() => undefined);
    if (streamController === undefined) return;
    streamController.error(reason);
    end('stream_truncated');
  }

  function cutOnAbort(): void {
    cutShort(new CapabilityRequestError('aborted', 'the request was aborted during the speech'));
  }

  return {
    start() {
      if (guard.signal?.aborted) {
        cutOnAbort();
        return;
      }
      guard.signal?.addEventListener('abort', cutOnAbort, { once: true });
      budgetTimer = setTimeout(() => {
        cutShort(
          new CapabilityRequestError(
            'timeout',
            `the speech ran past its ${guard.budgetMs} ms budget`,
          ),
        );
      }, guard.budgetMs);
    },
    attach(controller) {
      streamController = controller;
      if (cause === undefined) return;
      controller.error(cause);
      end('stream_truncated');
    },
    stop,
    end,
    isCut: () => cause !== undefined,
    cutError: () => cause ?? new CapabilityRequestError('aborted', 'the speech was not cut'),
  };
}

/**
 * {@link readFirstAudio} under the watch. A cut cancels the reader, so the read that was waiting
 * ends as "no audio"; the cut is the real reason and replaces that error.
 */
async function readFirstAudioWatched(
  reader: ReadableStreamDefaultReader<SpeechFrame>,
  watch: StreamWatch,
): Promise<Uint8Array> {
  try {
    return await readFirstAudio(reader);
  } catch (error) {
    watch.stop();
    throw watch.isCut() ? watch.cutError() : error;
  }
}

/**
 * The tail of a stream: pass audio on, and finish exactly once however it ends.
 *
 * `pull` must hand over audio, close or error on every call: a frame without audio (the
 * closing frame, code 20000000) has nothing to enqueue, and returning then would leave the
 * consumer waiting for a pull that never comes - the stream, its log row and its slot hang.
 *
 * The budget and the caller's signal are watched by `watch` (see `watchStream`) and both end the
 * stream the way any other mid-stream failure does.
 */
function pipeAudio(
  first: Uint8Array,
  reader: ReadableStreamDefaultReader<SpeechFrame>,
  watch: StreamWatch,
): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(first);
      watch.attach(controller);
    },
    async pull(controller) {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (watch.isCut()) return;
          if (done) {
            controller.close();
            watch.end();
            return;
          }
          if (!value.isSuccess) {
            controller.error(new Error('the upstream failed mid-stream'));
            watch.end('stream_truncated');
            return;
          }
          if (value.audio) {
            controller.enqueue(value.audio);
            return;
          }
        }
      } catch (error) {
        controller.error(error);
        watch.end('stream_truncated');
      }
    },
    async cancel() {
      await reader.cancel().catch(() => undefined);
      watch.end('stream_truncated');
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
  const voice = plan.inputFor(won.provider).voice;
  let isFinished = false;
  const finish = (note?: string): void => {
    if (isFinished) return;
    isFinished = true;
    logSpeech(context, { won, model: voice, note, stream: true });
    admission.release();
  };
  const guard: StreamGuard = { signal: request.signal, budgetMs: TTS_STREAM_BUDGET_MS };
  const watch = watchStream(reader, finish, guard);
  watch.start();
  const first = await readFirstAudioWatched(reader, watch);
  const response = new Response(pipeAudio(first, reader, watch), {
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
    logSpeech({ request, startedAt, admission }, { failure: error, stream: mode === 'stream' });
    throw error;
  } finally {
    // A stream keeps its slot until it ends; everything else lets go now.
    if (!isHandedOff) admission.release();
  }
}
