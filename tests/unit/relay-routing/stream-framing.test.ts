import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relay } from '@/lib/proxy';
import { MAX_SSE_LINE_BYTES } from '@/lib/upstream';
import { prepareTestEnv } from '../test-helpers';
import {
  anthropicProvider,
  clientRequest,
  controlledSseResponse,
  logRows,
  makeRoute,
  readRest,
  readUntil,
  recordingFetch,
  sseResponse,
  target,
} from './fixtures';

/**
 * C-ROUTE-RELAY, stream framing half: the rewrite must never hold a stream back and
 * never bound a body it cannot parse.
 *
 * These two cases regress real behaviour that only the routed path had:
 *
 * 1. SSE allows a bare `\r` as a line terminator. Rewriting only on `\n` meant a
 *    CR-only upstream delivered nothing until its connection closed - a live answer
 *    that the client would have rendered word by word arrived in one lump at the end.
 * 2. An upstream that answers `stream: true` with a non-SSE body (an HTML error page
 *    from a self-hosted gateway, one oversized JSON document) has no line terminator
 *    at all, so the pending buffer grew with the body. Every other body path in the
 *    relay is budgeted (`MAX_SSE_BUFFER`, `ERROR_BODY_BUFFER_LIMIT`,
 *    `bufferSuccessBody`), so this one must be too.
 */

const STREAM_BODY = {
  model: 'pool-primary',
  max_tokens: 16,
  stream: true,
  messages: [{ role: 'user', content: 'hi' }],
};

/** One routed streaming relay call against a test-driven upstream. */
async function startRoutedStream() {
  const provider = anthropicProvider();
  makeRoute({
    publicModelId: 'pool-primary',
    targets: [target(provider, 'claude-3-5-sonnet')],
  });
  const upstream = controlledSseResponse();
  const result = await relay({
    protocol: 'anthropic',
    request: clientRequest('anthropic', STREAM_BODY),
    body: STREAM_BODY,
    fetchImpl: () => Promise.resolve(upstream.response),
  });
  const body = result.response.body;
  if (!body) throw new Error('a streaming relay must always carry a body');
  return { upstream, result, reader: body.getReader() };
}

describe('relay(): SSE line framing', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('delivers a CR-only stream event by event, byte for byte', async () => {
    const { upstream, reader } = await startRoutedStream();

    const firstEvent = 'event: ping\rdata: {"type":"ping","n":1}\r\r';
    upstream.push(firstEvent);
    // Held back until the connection closed before this fix, so this read would stall.
    const delivered = await readUntil(reader, (received) => received.length >= firstEvent.length);
    expect(delivered).toBe(firstEvent);

    const secondEvent = 'data: {"type":"message_delta","usage":{"output_tokens":2}}\r\r';
    upstream.push(secondEvent);
    upstream.close();
    expect(await readRest(reader)).toBe(secondEvent);

    expect(delivered + secondEvent).toBe(firstEvent + secondEvent);
    expect(logRows()[0]).toMatchObject({
      model: 'pool-primary',
      attempts: 1,
      stream: 1,
      status: 200,
      output_tokens: 2,
    });
  });

  it('still rewrites the model field when the terminator is a bare CR', async () => {
    const { upstream, reader } = await startRoutedStream();

    upstream.push('data: {"type":"message_start","message":{"model":"claude-3-5-sonnet"}}\r\r');
    const rewritten = 'data: {"type":"message_start","message":{"model":"pool-primary"}}\r\r';
    const delivered = await readUntil(reader, (received) => received.length >= rewritten.length);
    expect(delivered).toBe(rewritten);

    upstream.push('data: {"type":"message_stop"}\r\r');
    upstream.close();
    expect(await readRest(reader)).toBe('data: {"type":"message_stop"}\r\r');
  });

  it('keeps a CRLF stream byte-identical, including a terminator split across chunks', async () => {
    const provider = anthropicProvider();
    makeRoute({
      publicModelId: 'pool-primary',
      targets: [target(provider, 'claude-3-5-sonnet')],
    });
    // The upstream answers in two writes, with the CRLF pair split between them.
    const chunks = ['event: ping\r\ndata: {"type":"ping","n":1}\r', '\ndata: {"type":"stop"}\r\n'];
    const result = await relay({
      protocol: 'anthropic',
      request: clientRequest('anthropic', STREAM_BODY),
      body: STREAM_BODY,
      fetchImpl: recordingFetch([sseResponse(chunks)]),
    });

    expect(await result.response.text()).toBe(chunks.join(''));
  });

  it('forwards an endless line verbatim instead of buffering the whole body', async () => {
    const { upstream, reader } = await startRoutedStream();

    // A `stream: true` request answered with a non-SSE body: no terminator anywhere.
    const giant = `<!DOCTYPE html>${'x'.repeat(MAX_SSE_LINE_BYTES + 4_096)}`;
    upstream.push(giant);
    // Before the fix this read stalled until the body ended, and memory grew with it.
    const delivered = await readUntil(reader, (received) => received.length >= giant.length);
    expect(delivered).toBe(giant);

    // The line is abandoned, not corrupted: the following well-formed event is still
    // forwarded with its terminator and still rewritten.
    upstream.push('\n');
    upstream.push('data: {"type":"message_delta","usage":{"output_tokens":3}}\n');
    upstream.close();
    const rest = await readRest(reader);
    expect(rest).toBe('\ndata: {"type":"message_delta","usage":{"output_tokens":3}}\n');
    // Nothing was dropped between the abandoned head and the events that follow it.
    expect(delivered).toHaveLength(giant.length);
    expect(logRows()[0]).toMatchObject({ output_tokens: 3, stream: 1 });
  });

  it('does not truncate an abandoned line shorter than the budget plus one chunk', async () => {
    const { upstream, reader } = await startRoutedStream();

    const oversized = 'y'.repeat(MAX_SSE_LINE_BYTES + 1);
    upstream.push(oversized);
    upstream.push('z');
    upstream.close();

    expect(await readRest(reader)).toBe(`${oversized}z`);
  });
});
