import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { speak, type SpeechRequest, type SpeechResult } from '@/lib/media/gateway/speak';
import type { MediaCaller } from '@/lib/media/types';
import { addCredential, keyFor } from '../pool-fixtures';
import { memberCaller } from '../caller-fixtures';
import { chunkedBody } from '../assets/fixtures';
import {
  HOST,
  TTS_PATH,
  closeWorld,
  countRows,
  createStub,
  jsonReply,
  openWorld,
  quotaUsed,
  readLogRows,
  speechAudio,
  speechProviderAt,
  textReply,
  ttsBody,
  ttsFrameLine,
  type GatewayWorld,
  type RecordedCall,
  type StubUpstream,
} from './gateway-fixtures';

const PATH = '/api/v1/media/audio/speech';
const DAY_MS = 86_400_000;
const encoder = new TextEncoder();

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

function tagOf(call: RecordedCall): string {
  return /^(?:sk-test-)(.+)-0123456789abcdef$/.exec(call.headers['x-api-key'] ?? '')?.[1] ?? 'none';
}

/** The upstream's NDJSON answer for `lines`, delivered as one buffered body. */
function bufferedReply(...lines: string[]): Response {
  return textReply(ttsBody(...lines), 200, { 'content-type': 'application/json' });
}

/** The same answer delivered line by line, the way a chunked HTTP body arrives. */
function chunkedReply(lines: string[], failWith?: Error): Response {
  return chunkedBody(
    lines.map((line) => encoder.encode(`${line}\n`)),
    { headers: { 'content-type': 'application/json' }, failWith },
  );
}

/** An answer whose body stays open after `lines`, so only a cancel can release the socket. */
function openEndedReply(lines: string[], onCancel: () => void): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const line of lines) controller.enqueue(encoder.encode(`${line}\n`));
    },
    cancel() {
      onCancel();
    },
  });
  return new Response(body, { status: 200 });
}

/** Read a stream to its end, failing instead of hanging when it never ends. */
async function drain(response: Response): Promise<Uint8Array> {
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let hasTimedOut = false;
  const timer = setTimeout(() => {
    hasTimedOut = true;
    void reader.cancel();
  }, 2000);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
  }
  if (hasTimedOut) throw new Error('the stream never ended');
  return Buffer.concat(chunks);
}

function streamOf(result: SpeechResult): Response {
  if (result.mode !== 'stream') throw new Error('expected a stream result');
  return result.response;
}

describe('speak', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;
  let providerId: string;
  const audio = speechAudio();
  const firstHalf = audio.slice(0, 64);
  const secondHalf = audio.slice(64);
  const goodFrames = [
    ttsFrameLine(0, firstHalf),
    ttsFrameLine(0, secondHalf),
    ttsFrameLine(20_000_000),
  ];

  function say(
    stub: StubUpstream,
    body: Record<string, unknown> = { text: 'hello there' },
    overrides: Partial<SpeechRequest> = {},
  ) {
    return speak({ caller, body, path: PATH, fetchImpl: stub.fetchImpl, ...overrides });
  }

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
    providerId = speechProviderAt(HOST.primary).id;
    addCredential(providerId, 'a');
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('response "url"', () => {
    it('stores_the_audio_as_an_asset_and_answers_with_it', async () => {
      const stub = createStub(() => bufferedReply(...goodFrames));

      const result = await say(stub, { text: 'hello there' });

      expect(result.mode).toBe('url');
      if (result.mode !== 'url') throw new Error('unreachable');
      expect(result.asset).toMatchObject({
        kind: 'audio',
        mime: 'audio/mpeg',
        bytes: audio.length,
        origin: 'generated',
        capability_id: 'tts',
        user_id: 'user-1',
        title: 'hello there',
      });
      expect(Number(result.asset.expires_at) - Number(result.asset.created_at)).toBe(7 * DAY_MS);
      expect(result.voice).toBe('zh_male_shaonianzixin_uranus_bigtts');
      expect(quotaUsed(caller, 'tts')).toBe(1);
    });

    it('sends_the_documented_request_with_the_key_in_the_header_only', async () => {
      const stub = createStub(() => bufferedReply(...goodFrames));

      await say(stub, { text: 'hello there', voice: 'zh_female_vv_uranus_bigtts', speed: 1.5 });

      const call = stub.calls[0];
      expect(call).toMatchObject({ method: 'POST', path: TTS_PATH });
      expect(call?.headers['x-api-key']).toBe(keyFor('a'));
      expect(call?.headers['x-api-resource-id']).toBe('seed-tts-2.0');
      expect(call?.headers['x-api-connect-id']).toMatch(/^[0-9a-f-]{36}$/);
      const body = JSON.parse(call?.body ?? '{}') as {
        req_params: { text: string; speaker: string; audio_params: Record<string, unknown> };
      };
      expect(body.req_params).toMatchObject({
        text: 'hello there',
        speaker: 'zh_female_vv_uranus_bigtts',
        audio_params: { format: 'mp3', sample_rate: 24000, speech_rate: 50 },
      });
      expect(call?.body).not.toContain(keyFor('a'));
    });

    it('writes_one_log_row_without_the_stream_flag', async () => {
      const stub = createStub(() => bufferedReply(...goodFrames));

      const result = await say(stub);

      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        protocol: 'media',
        path: PATH,
        capability: 'tts',
        status: 200,
        error: null,
        stream: 0,
        user_id: 'user-1',
        input_tokens: null,
        output_tokens: null,
        asset_id: result.mode === 'url' ? result.asset.id : null,
      });
    });

    it.each([
      [1, 1],
      [1000, 1],
      [1001, 2],
      [2000, 2],
      [2500, 3],
    ])('charges_a_text_of_%i_characters_as_%i_units', async (chars, units) => {
      process.env.MEDIA_TTS_MAX_CHARS = '5000';
      const stub = createStub(() => bufferedReply(...goodFrames));

      await say(stub, { text: 'a'.repeat(chars) });

      expect(quotaUsed(caller, 'tts')).toBe(units);
    });

    it('gives_every_unit_back_when_the_upstream_fails', async () => {
      process.env.MEDIA_TTS_MAX_CHARS = '5000';
      const stub = createStub(() => jsonReply({ error: { message: 'sensitive content' } }, 400));

      const error = await failureOf(say(stub, { text: 'a'.repeat(2500) }));

      expect(error).toMatchObject({ failure: 'content_rejected' });
      expect(quotaUsed(caller, 'tts')).toBe(0);
      expect(readLogRows()[0]).toMatchObject({ status: 422, error: 'content_rejected' });
    });

    it('rotates_to_the_next_key_but_never_repeats_an_uncertain_paid_call', async () => {
      addCredential(speechProviderAt(HOST.secondary, { name: 'Second' }).id, 'c');
      const stub = createStub(() => textReply('gateway trouble', 504));

      const error = await failureOf(say(stub));

      expect(error).toMatchObject({ failure: 'submission_unknown' });
      expect(stub.calls).toHaveLength(1);
    });

    it('fails_with_an_invalid_provider_response_for_a_failure_frame', async () => {
      const stub = createStub(() => bufferedReply(ttsFrameLine(55_000_000, undefined, 'boom')));

      const error = await failureOf(say(stub));

      expect(error).toMatchObject({ failure: 'invalid_provider_response' });
      expect(quotaUsed(caller, 'tts')).toBe(0);
      expect(countRows('media_assets')).toBe(0);
    });
  });

  describe('bad requests', () => {
    it('rejects_a_text_longer_than_the_limit_before_anything_is_spent', async () => {
      const stub = createStub(() => bufferedReply(...goodFrames));

      const error = await failureOf(say(stub, { text: 'a'.repeat(1001) }));

      expect(error).toMatchObject({ code: 'text_too_long', field: 'text' });
      expect(stub.calls).toHaveLength(0);
      expect(quotaUsed(caller, 'tts')).toBe(0);
    });

    it('accepts_a_text_of_exactly_the_limit', async () => {
      const stub = createStub(() => bufferedReply(...goodFrames));

      await expect(say(stub, { text: 'a'.repeat(1000) })).resolves.toMatchObject({ mode: 'url' });
    });

    it.each(['', '   ', undefined, 42])('rejects_the_text_%j', async (text) => {
      const stub = createStub(() => bufferedReply(...goodFrames));

      const error = await failureOf(say(stub, { text }));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'text' });
      expect(stub.calls).toHaveLength(0);
    });

    it('rejects_an_unknown_response_mode', async () => {
      const stub = createStub(() => bufferedReply(...goodFrames));

      const error = await failureOf(say(stub, { text: 'hello', response: 'mp4' }));

      expect(error).toMatchObject({ code: 'invalid_request', field: 'response' });
    });

    it('refunds_and_frees_the_slot_for_a_voice_the_adapter_rejects', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const stub = createStub(() => bufferedReply(...goodFrames));

      const error = await failureOf(say(stub, { text: 'hello', voice: 'not a voice!' }));
      const retry = await say(stub, { text: 'hello' });

      expect(error).toMatchObject({ code: 'invalid_request', field: 'voice' });
      expect(retry.mode).toBe('url');
      expect(quotaUsed(caller, 'tts')).toBe(1);
    });
  });

  describe('response "stream"', () => {
    it('hands_the_audio_over_as_it_arrives_and_logs_a_clean_end', async () => {
      const stub = createStub(() => chunkedReply(goodFrames));

      const result = await say(stub, { text: 'hello there', response: 'stream' });
      const response = streamOf(result);
      const bytes = await drain(response);

      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('audio/mpeg');
      expect(Buffer.from(bytes)).toEqual(Buffer.from(audio));
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 200, error: null, stream: 1, capability: 'tts' });
      expect(countRows('media_assets')).toBe(0);
    });

    it('ends_the_stream_at_the_closing_frame_even_though_it_carries_no_audio', async () => {
      const stub = createStub(() => chunkedReply([...goodFrames, ttsFrameLine(20_000_000)]));

      const result = await say(stub, { text: 'hello there', response: 'stream' });

      await expect(drain(streamOf(result))).resolves.toHaveLength(audio.length);
    });

    it('answers_a_failure_before_the_first_frame_as_a_normal_error', async () => {
      const stub = createStub(() => textReply('overloaded', 503));

      const error = await failureOf(say(stub, { text: 'hello', response: 'stream' }));

      expect(error).toMatchObject({ failure: 'upstream_error' });
      expect(quotaUsed(caller, 'tts')).toBe(0);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 502, error: 'upstream_error', stream: 1 });
    });

    it('still_rotates_to_the_next_key_before_the_first_frame', async () => {
      addCredential(providerId, 'b');
      const stub = createStub((call) =>
        tagOf(call) === 'a' ? textReply('revoked', 401) : chunkedReply(goodFrames),
      );

      const result = await say(stub, { text: 'hello', response: 'stream' });

      expect(Buffer.from(await drain(streamOf(result)))).toEqual(Buffer.from(audio));
      expect(stub.calls.map(tagOf)).toEqual(['a', 'b']);
    });

    it('fails_and_closes_the_upstream_body_when_the_first_frame_is_a_failure', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      let isCancelled = false;
      const stub = createStub(() =>
        openEndedReply([ttsFrameLine(55_000_000, undefined, 'boom')], () => {
          isCancelled = true;
        }),
      );

      const error = await failureOf(say(stub, { text: 'hello', response: 'stream' }));

      expect(error).toMatchObject({ failure: 'invalid_provider_response' });
      expect(isCancelled).toBe(true);
      expect(quotaUsed(caller, 'tts')).toBe(0);
      const next = await say(createStub(() => bufferedReply(...goodFrames)), { text: 'again' });
      expect(next.mode).toBe('url');
    });

    it('fails_normally_for_an_upstream_that_ends_without_any_audio', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const stub = createStub(() => chunkedReply([ttsFrameLine(20_000_000)]));

      const error = await failureOf(say(stub, { text: 'hello', response: 'stream' }));

      expect(error).toMatchObject({ failure: 'invalid_provider_response' });
      expect(quotaUsed(caller, 'tts')).toBe(0);
      const again = await failureOf(say(stub, { text: 'again' }));
      expect(again).not.toMatchObject({ code: 'too_many_inflight' });
    });

    it('cuts_the_stream_and_logs_stream_truncated_when_a_failure_frame_follows_audio', async () => {
      const stub = createStub(() =>
        chunkedReply([ttsFrameLine(0, firstHalf), ttsFrameLine(55_000_000, undefined, 'boom')]),
      );

      const result = await say(stub, { text: 'hello there', response: 'stream' });
      const response = streamOf(result);
      const reader = (response.body as ReadableStream<Uint8Array>).getReader();
      const first = await reader.read();

      expect(first.done).toBe(false);
      await expect(reader.read()).rejects.toThrow();
      expect(response.headers.has('x-media-truncated')).toBe(false);
      const rows = readLogRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 200, error: 'stream_truncated', stream: 1 });
    });

    it('cuts_the_stream_when_the_connection_breaks_after_the_first_frame', async () => {
      const stub = createStub(() =>
        chunkedReply([ttsFrameLine(0, firstHalf)], new Error('connection reset')),
      );

      const result = await say(stub, { text: 'hello there', response: 'stream' });
      const reader = (streamOf(result).body as ReadableStream<Uint8Array>).getReader();
      await reader.read();

      await expect(reader.read()).rejects.toThrow();
      expect(readLogRows()[0]).toMatchObject({ status: 200, error: 'stream_truncated' });
    });

    it('holds_the_concurrency_slot_until_the_stream_ends', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const stub = createStub(() => chunkedReply(goodFrames));

      const running = streamOf(await say(stub, { text: 'one', response: 'stream' }));
      const refused = await failureOf(say(stub, { text: 'two', response: 'stream' }));
      await drain(running);
      const afterwards = await say(stub, { text: 'three' });

      expect(refused).toMatchObject({ code: 'too_many_inflight' });
      expect(afterwards.mode).toBe('url');
    });

    it('releases_the_slot_and_logs_when_the_client_cancels_the_download', async () => {
      process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
      const stub = createStub(() => chunkedReply(goodFrames));

      const running = streamOf(await say(stub, { text: 'one', response: 'stream' }));
      await running.body?.cancel();
      const afterwards = await say(stub, { text: 'two' });

      expect(afterwards.mode).toBe('url');
      expect(readLogRows()[0]).toMatchObject({ error: 'stream_truncated', stream: 1, status: 200 });
    });

    it('keeps_the_quota_unit_of_a_stream_that_was_cut', async () => {
      const stub = createStub(() =>
        chunkedReply([ttsFrameLine(0, firstHalf)], new Error('connection reset')),
      );

      const result = await say(stub, { text: 'hello there', response: 'stream' });
      const reader = (streamOf(result).body as ReadableStream<Uint8Array>).getReader();
      await reader.read();
      await reader.read().catch(() => undefined);

      // The audio that was already sent was billed by the upstream, so the unit stays spent.
      expect(quotaUsed(caller, 'tts')).toBe(1);
    });
  });
});
