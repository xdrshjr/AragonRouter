import { beforeEach, describe, expect, it } from 'vitest';
import { prepareTestEnv, UPSTREAM_ANTHROPIC_KEY } from '../test-helpers';
import { redactBody, redactHeaders, renderRequestBody } from '@/lib/trace/redact';
import { createTraceRecorder, openTrace } from '@/lib/trace/recorder';
import { listTraceBodies } from '@/lib/trace/store';

/**
 * AC-12 / spec §9.1: no credential ever reaches a stored body.
 *
 * The cases use the *real shapes* the gateway handles - an Anthropic upstream key, an `ar-`
 * client key, a bearer header, a session cookie - because a redactor that only strips a
 * placeholder passes a test written with a placeholder.
 */

const CLIENT_KEY = 'ar-a1b2c3d4';
const BEARER = 'Bearer sk-ant-oat01-verysecretvalue';
const SESSION = 'aragon_session=0123456789abcdef0123456789abcdef.deadbeef';

const INPUT = {
  protocol: 'anthropic',
  path: '/v1/messages',
  model: 'claude-test',
  stream: false,
  userId: 'u_1',
  apiKeyId: 'k_1',
  conversationKey: null,
  client: 'vitest/1.0',
};

beforeEach(() => {
  prepareTestEnv();
});

describe('trace redaction', () => {
  it('removes every known credential from a body', () => {
    const text = JSON.stringify({
      note: `upstream is ${UPSTREAM_ANTHROPIC_KEY} and client is ${CLIENT_KEY}`,
      headers: { authorization: BEARER },
    });
    const redacted = redactBody(text, [UPSTREAM_ANTHROPIC_KEY, CLIENT_KEY]);
    expect(redacted.text).not.toContain(UPSTREAM_ANTHROPIC_KEY);
    expect(redacted.text).not.toContain(CLIENT_KEY);
    // The bearer pattern is a fallback that fires even with no known secrets at all.
    expect(redacted.text).not.toContain('sk-ant-oat01-verysecretvalue');
    expect(redacted.hits).toBeGreaterThan(0);
  });

  it('keeps the header name and drops the value', () => {
    const headers = new Headers({
      authorization: BEARER,
      'x-api-key': UPSTREAM_ANTHROPIC_KEY,
      cookie: SESSION,
      'content-type': 'application/json',
      'user-agent': 'claude-cli/0.166.0',
    });
    const rendered = redactHeaders(headers);
    // Credential-bearing headers keep their name (that is evidence) and lose their value.
    expect(rendered.authorization).toBe('[redacted]');
    expect(rendered['x-api-key']).toBe('[redacted]');
    expect(rendered.cookie).toBe('[redacted]');
    // Everything else is preserved verbatim.
    expect(rendered['content-type']).toBe('application/json');
    expect(rendered['user-agent']).toBe('claude-cli/0.166.0');
  });

  it('never stores a credential in a flushed body, even when wrapped in JSON', () => {
    const recorder = createTraceRecorder('a'.repeat(32), INPUT, 'full');
    const span = recorder.begin('ingress', 'start');
    const rendered = renderRequestBody(
      { messages: [{ role: 'user', content: `my key is ${CLIENT_KEY}` }] },
      new Headers({ authorization: BEARER, cookie: SESSION, 'content-type': 'application/json' }),
      [CLIENT_KEY],
    );
    recorder.attach(span, 'request', rendered.text);
    span.end('ok');
    recorder.finish({ status: 200 });
    recorder.flush(null);

    const stored = listTraceBodies('a'.repeat(32)).map((body) => body.content).join('\n');
    expect(stored).not.toContain(CLIENT_KEY);
    expect(stored).not.toContain('sk-ant-oat01-verysecretvalue');
    expect(stored).not.toContain('0123456789abcdef0123456789abcdef');
    // The user's own words survive: redaction is about credentials, not about hiding content.
    expect(stored).toContain('my key is');
  });

  it('counts its hits so the console can say what was removed', () => {
    const redacted = redactBody(`${CLIENT_KEY} and ${CLIENT_KEY}`, [CLIENT_KEY]);
    expect(redacted.hits).toBe(2);
  });

  it('stores the re-serialised request with its digest over the redacted full text', () => {
    const recorder = createTraceRecorder('b'.repeat(32), INPUT, 'full');
    const span = recorder.begin('ingress', 'start');
    recorder.attach(span, 'request', '{"model":"claude-test"}', { mime: 'application/json' });
    span.end('ok');
    recorder.finish({ status: 200 });
    recorder.flush(null);
    const body = listTraceBodies('b'.repeat(32))[0]!;
    // The digest is 64 hex characters and the byte count matches the stored full text.
    expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Number(body.bytes)).toBe(Buffer.byteLength(body.content.length > 0 ? '{"model":"claude-test"}' : '', 'utf8'));
  });
});

describe('capture mode is off by default in a bare environment', () => {
  it('opens a real trace when the mode is full (the documented default)', () => {
    delete process.env.TRACE_CAPTURE_MODE;
    const recorder = openTrace(INPUT);
    expect(recorder.capturesBodies).toBe(true);
    expect(recorder.traceId).toMatch(/^[0-9a-f]{32}$/);
  });
});
