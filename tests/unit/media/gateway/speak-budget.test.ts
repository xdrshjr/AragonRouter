import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TTS_STREAM_BUDGET_MS,
  speak,
  type SpeechRequest,
  type SpeechResult,
} from '@/lib/media/gateway/speak';
import type { MediaCaller } from '@/lib/media/types';
import { addCredential } from '../pool-fixtures';
import { memberCaller } from '../caller-fixtures';
import { chunkedBody } from '../assets/fixtures';
import {
  HOST,
  closeWorld,
  createStub,
  openWorld,
  quotaUsed,
  readLogRows,
  speechAudio,
  speechProviderAt,
  ttsFrameLine,
  type GatewayWorld,
  type StubUpstream,
} from './gateway-fixtures';

/**
 * W3-5 d (RT-7): a streamed speech response has a total time budget and follows the caller.
 * Once the response head is out, the upstream's own timeout and the caller's signal no longer
 * reach the body, so a stalled or trickling upstream used to hold the stream, its log row and
 * the caller's concurrency slot for good.
 */

const PATH = '/api/v1/media/audio/speech';
const encoder = new TextEncoder();

/** An answer that sends `lines` and then goes quiet, ending only when the reader cancels. */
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

function streamOf(result: SpeechResult): ReadableStream<Uint8Array> {
  if (result.mode !== 'stream') throw new Error('expected a stream result');
  return result.response.body as ReadableStream<Uint8Array>;
}

describe('a streamed speech response and its time budget', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;
  let upstreamCancels: number;
  const firstChunk = speechAudio().slice(0, 64);

  function say(stub: StubUpstream, overrides: Partial<SpeechRequest> = {}) {
    return speak({
      caller,
      body: { text: 'hello there', response: 'stream' },
      path: PATH,
      fetchImpl: stub.fetchImpl,
      ...overrides,
    });
  }

  /** An upstream that delivers one audio frame and then stalls. */
  function stallingUpstream(): StubUpstream {
    return createStub(() =>
      openEndedReply([ttsFrameLine(0, firstChunk)], () => {
        upstreamCancels += 1;
      }),
    );
  }

  beforeEach(() => {
    world = openWorld();
    process.env.MEDIA_MAX_INFLIGHT_PER_CALLER = '1';
    caller = memberCaller();
    upstreamCancels = 0;
    addCredential(speechProviderAt(HOST.primary).id, 'a');
  });

  afterEach(() => {
    vi.useRealTimers();
    closeWorld(world);
  });

  it('states_the_budget_as_five_minutes', () => {
    expect(TTS_STREAM_BUDGET_MS).toBe(300_000);
  });

  describe('the budget', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    });

    it('cuts_a_stalled_stream_when_the_budget_is_spent_and_frees_everything', async () => {
      const stub = stallingUpstream();
      const reader = streamOf(await say(stub)).getReader();
      await reader.read();
      const waiting = reader.read();
      const outcome = expect(waiting).rejects.toThrow();

      await vi.advanceTimersByTimeAsync(TTS_STREAM_BUDGET_MS);
      await outcome;

      expect(upstreamCancels).toBe(1);
      expect(readLogRows()).toHaveLength(1);
      expect(readLogRows()[0]).toMatchObject({ status: 200, error: 'stream_truncated', stream: 1 });
      // The slot is back: with a limit of one, a second call is admitted again.
      await expect(
        say(createStub(() => openEndedReply([ttsFrameLine(0, firstChunk)], () => undefined))),
      ).resolves.toMatchObject({ mode: 'stream' });
    });

    it('does_not_cut_the_stream_a_moment_before_the_budget_is_spent', async () => {
      const stub = stallingUpstream();
      const reader = streamOf(await say(stub)).getReader();
      await reader.read();
      let hasSettled = false;
      const waiting = reader.read().then(
        () => {
          hasSettled = true;
        },
        () => {
          hasSettled = true;
        },
      );

      await vi.advanceTimersByTimeAsync(TTS_STREAM_BUDGET_MS - 1);

      expect(hasSettled).toBe(false);
      expect(readLogRows()).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      await waiting;
      expect(readLogRows()).toHaveLength(1);
    });

    it('keeps_the_quota_unit_of_a_stream_that_ran_out_of_time', async () => {
      const reader = streamOf(await say(stallingUpstream())).getReader();
      await reader.read();
      const outcome = expect(reader.read()).rejects.toThrow();

      await vi.advanceTimersByTimeAsync(TTS_STREAM_BUDGET_MS);
      await outcome;

      expect(quotaUsed(caller, 'tts')).toBe(1);
    });

    it('holds_one_timer_while_streaming_and_none_once_the_stream_has_ended', async () => {
      const frames = [ttsFrameLine(0, firstChunk), ttsFrameLine(20_000_000)];
      const stub = createStub(() =>
        chunkedBody(
          frames.map((line) => encoder.encode(`${line}\n`)),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
      const response = streamOf(await say(stub));

      expect(vi.getTimerCount()).toBe(1);
      await new Response(response).arrayBuffer();

      expect(vi.getTimerCount()).toBe(0);
    });

    it('holds_no_timer_after_the_client_cancels_the_download', async () => {
      const stream = streamOf(await say(stallingUpstream()));

      expect(vi.getTimerCount()).toBe(1);
      await stream.cancel();

      expect(vi.getTimerCount()).toBe(0);
      expect(upstreamCancels).toBe(1);
    });

    it('holds_no_timer_after_the_upstream_failed_mid_stream', async () => {
      const stub = createStub(() =>
        chunkedBody([encoder.encode(`${ttsFrameLine(0, firstChunk)}\n`)], {
          headers: { 'content-type': 'application/json' },
          failWith: new Error('connection reset'),
        }),
      );
      const reader = streamOf(await say(stub)).getReader();
      await reader.read();

      await expect(reader.read()).rejects.toThrow();

      expect(vi.getTimerCount()).toBe(0);
    });

    it('holds_no_timer_when_the_upstream_failed_before_any_stream_started', async () => {
      const stub = createStub(() => new Response('overloaded', { status: 503 }));

      await expect(say(stub)).rejects.toMatchObject({ failure: 'upstream_error' });

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('the caller hanging up', () => {
    it('cuts_the_stream_when_the_request_is_aborted_and_frees_everything', async () => {
      const hangUp = new AbortController();
      const reader = streamOf(await say(stallingUpstream(), { signal: hangUp.signal })).getReader();
      await reader.read();
      const outcome = expect(reader.read()).rejects.toThrow();

      hangUp.abort();
      await outcome;

      expect(upstreamCancels).toBe(1);
      expect(readLogRows()[0]).toMatchObject({ status: 200, error: 'stream_truncated', stream: 1 });
      await expect(
        say(createStub(() => openEndedReply([ttsFrameLine(0, firstChunk)], () => undefined))),
      ).resolves.toMatchObject({ mode: 'stream' });
    });

    it('logs_one_row_even_when_the_abort_and_the_client_cancel_both_happen', async () => {
      const hangUp = new AbortController();
      const stream = streamOf(await say(stallingUpstream(), { signal: hangUp.signal }));
      const reader = stream.getReader();
      await reader.read();

      hangUp.abort();
      await reader.cancel().catch(() => undefined);

      await vi.waitFor(() => expect(readLogRows()).toHaveLength(1));
    });
  });

  describe('the wait for the first audio frame', () => {
    /** An upstream whose response head is out and whose body never sends a frame. */
    function silentUpstream(): StubUpstream {
      return createStub(() =>
        openEndedReply([], () => {
          upstreamCancels += 1;
        }),
      );
    }

    it('gives_up_on_an_upstream_that_sends_no_first_frame_and_frees_the_slot', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const outcome = expect(say(silentUpstream())).rejects.toMatchObject({ failure: 'timeout' });

      await vi.advanceTimersByTimeAsync(TTS_STREAM_BUDGET_MS);
      await outcome;

      expect(upstreamCancels).toBe(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(readLogRows()).toHaveLength(1);
      // Nothing was delivered, so the unit goes back like for any other timeout.
      expect(quotaUsed(caller, 'tts')).toBe(0);
      await expect(say(stallingUpstream())).resolves.toMatchObject({ mode: 'stream' });
    });

    it('stops_waiting_for_the_first_frame_when_the_caller_hangs_up', async () => {
      const hangUp = new AbortController();
      const stub = silentUpstream();
      const outcome = expect(say(stub, { signal: hangUp.signal })).rejects.toMatchObject({
        failure: 'aborted',
      });
      await vi.waitFor(() => expect(stub.calls).toHaveLength(1));

      hangUp.abort();
      await outcome;

      expect(readLogRows()).toHaveLength(1);
      // The upstream may already have been paid, so a hang-up keeps the unit.
      expect(quotaUsed(caller, 'tts')).toBe(1);
      await expect(say(stallingUpstream())).resolves.toMatchObject({ mode: 'stream' });
    });

    it('refuses_a_call_whose_signal_is_already_aborted_without_holding_anything', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const hangUp = new AbortController();
      hangUp.abort();

      await expect(say(silentUpstream(), { signal: hangUp.signal })).rejects.toMatchObject({
        failure: 'aborted',
      });

      expect(vi.getTimerCount()).toBe(0);
      await expect(say(stallingUpstream())).resolves.toMatchObject({ mode: 'stream' });
    });
  });
});
