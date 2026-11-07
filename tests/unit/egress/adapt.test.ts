import { readFileSync, readdirSync } from 'node:fs';
import { PassThrough, Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  assertPlainBody,
  isCompressedEncoding,
  toHeaders,
  toWebResponse,
} from '@/lib/egress/dialer/adapt';
import { EgressError } from '@/lib/egress/types';

/**
 * `IncomingMessage` -> `Response`, so the dialed path returns exactly the shape `fetch`
 * returns. The four constraints of `adapt.ts` are all asserted here, including the two that
 * are really *warnings* for the next editor: it must not call `buildClientHeaders`, and
 * nobody may start reading `response.url` (the constructed response has an empty one).
 */

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

interface FakeMessageInit {
  statusCode?: number;
  statusMessage?: string;
  headers?: Record<string, string | string[] | undefined>;
  body?: string[];
}

interface FakeMessage extends IncomingMessage {
  wasDestroyed(): boolean;
  wasResumed(): boolean;
}

/** A real `Readable` dressed as `IncomingMessage`: the fields `adapt.ts` actually uses. */
function fakeMessage(init: FakeMessageInit = {}): FakeMessage {
  const stream = Readable.from((init.body ?? []).map((chunk) => Buffer.from(chunk, 'utf8')));
  return dressStream(stream, init);
}

function dressStream(stream: Readable, init: FakeMessageInit = {}): FakeMessage {
  // The originals are captured first: assigning `stream.destroy` on the same object would
  // make the "record and forward" wrapper call itself forever.
  const realDestroy = stream.destroy.bind(stream);
  const realResume = stream.resume.bind(stream);
  let destroyed = false;
  let resumed = false;
  stream.destroy = ((error?: Error) => {
    destroyed = true;
    return realDestroy(error);
  }) as Readable['destroy'];
  stream.resume = (() => {
    resumed = true;
    return realResume();
  }) as Readable['resume'];

  const message = stream as unknown as FakeMessage;
  message.headers = init.headers ?? {};
  message.statusCode = init.statusCode ?? 200;
  message.statusMessage = init.statusMessage ?? 'OK';
  message.wasDestroyed = () => destroyed;
  message.wasResumed = () => resumed;
  return message;
}

describe('toWebResponse', () => {
  it('answers 204 / 205 / 304 with no body at all', async () => {
    for (const status of [204, 205, 304]) {
      const message = fakeMessage({ statusCode: status, statusMessage: 'No Content', body: ['ignored'] });
      const response = toWebResponse(message);
      expect(response.status, String(status)).toBe(status);
      expect(response.body, 'a null-body status must not carry a stream').toBeNull();
      expect(await response.text()).toBe('');
      // The upstream stream is drained, never left half-read.
      expect(message.wasResumed(), 'resume() drains the upstream stream').toBe(true);
    }
  });

  it('streams a normal body and keeps the status text', async () => {
    const message = fakeMessage({
      statusCode: 201,
      statusMessage: 'Created',
      headers: { 'content-type': 'application/json' },
      body: ['{"ok":', 'true}'],
    });
    const response = toWebResponse(message);
    expect(response.status).toBe(201);
    expect(response.statusText).toBe('Created');
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.text()).toBe('{"ok":true}');
  });

  it('appends duplicated headers instead of overwriting them', () => {
    const message = fakeMessage({
      headers: { 'set-cookie': ['a=1', 'b=2'], 'x-single': 'one' },
    });
    const headers = toHeaders(message);
    expect(headers.get('x-single')).toBe('one');
    // `Headers` folds repeated values into one comma-joined line, and no value is lost.
    expect(headers.get('set-cookie')).toBe('a=1, b=2');
  });

  it('skips an undefined header value', () => {
    const headers = toHeaders(fakeMessage({ headers: { 'x-empty': undefined, 'x-set': 'yes' } }));
    expect(headers.has('x-empty')).toBe(false);
    expect(headers.get('x-set')).toBe('yes');
  });

  it('rejects a compressed body on a request that never negotiated one', () => {
    for (const encoding of ['gzip', 'br', 'deflate ', 'GZIP']) {
      const message = fakeMessage({ headers: { 'content-encoding': encoding } });
      expect(() => toWebResponse(message), encoding).toThrow(EgressError);
      expect(() => toWebResponse(message), encoding).toThrow(
        'upstream sent a compressed body on an unnegotiated request',
      );
      expect(message.wasDestroyed(), encoding).toBe(true);
    }
  });

  it('treats identity and an absent encoding as plain', () => {
    expect(isCompressedEncoding(undefined)).toBe(false);
    expect(isCompressedEncoding(null)).toBe(false);
    expect(isCompressedEncoding('')).toBe(false);
    expect(isCompressedEncoding('identity')).toBe(false);
    expect(isCompressedEncoding(' gzip ')).toBe(true);
    expect(() => assertPlainBody(fakeMessage({ headers: { 'content-encoding': 'identity' } }))).not.toThrow();
  });

  it('answers an empty url and nobody reads it', () => {
    const response = toWebResponse(fakeMessage({ headers: { 'content-type': 'text/plain' }, body: ['x'] }));
    expect(response.url).toBe('');

    // The consumers of a relayed response read only status / statusText / headers / body.
    for (const file of ['src/lib/proxy.ts', 'src/lib/route-relay.ts']) {
      const source = readFileSync(`${REPO_ROOT}${file}`, 'utf8');
      expect(source, file).not.toMatch(/\bupstream\.url\b/);
      expect(source, file).not.toMatch(/\b(?:response|pooled|message)\.url\b/);
      expect(source, file).toMatch(/upstream\.(status|statusText|headers|body)/);
    }
  });

  it('does not import buildClientHeaders (it belongs to proxy.ts, which knows the stream bit)', () => {
    for (const file of readdirSync(`${REPO_ROOT}src/lib/egress/dialer`)) {
      const text = readFileSync(`${REPO_ROOT}src/lib/egress/dialer/${file}`, 'utf8');
      const importLines = text
        .split('\n')
        .filter((line) => /^\s*(import|export)\b.*\bfrom\b/.test(line));
      expect(importLines.join('\n'), file).not.toContain('buildClientHeaders');
    }
    // The prose in `adapt.ts` explains why it stays out; only the import surface is asserted.
    const adapt = readFileSync(`${REPO_ROOT}src/lib/egress/dialer/adapt.ts`, 'utf8');
    expect(adapt).toMatch(/buildClientHeaders\(upstream, stream\)/);
  });
});

describe('toWebResponse stream behaviour', () => {
  it('hands the upstream bytes through without re-framing them', async () => {
    const source = new PassThrough();
    const message = dressStream(source, { headers: { 'content-type': 'text/event-stream' } });
    source.write('data: one\n\n');
    source.write('data: two\n\n');
    source.end();
    const response = toWebResponse(message);
    expect(await response.text()).toBe('data: one\n\ndata: two\n\n');
  });
});
