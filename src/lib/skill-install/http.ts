import { authorizeClientRequest, ok, withAuth, type AuthHandler } from '@/lib/api-helpers';
import { InstallError, validateInstallOrigin } from './validation';

/** All responses, including guards and internal failures, get the same private headers. */
export async function installResponse(
  action: () => Response | Promise<Response>,
): Promise<Response> {
  let response: Response;
  try { response = await action(); }
  catch (error) {
    const known = error instanceof InstallError ? error : new InstallError('installation_failed');
    response = new Response(JSON.stringify({ error: { code: known.code, message: known.code } }),
      { status: known.status, headers: { 'content-type': 'application/json; charset=utf-8',
        ...(known.retryAfter ? { 'retry-after': String(known.retryAfter) } : {}) } });
  }
  response.headers.set('cache-control', 'no-store');
  response.headers.set('x-content-type-options', 'nosniff');
  return response;
}

/** Owner session endpoints retain the console's existing CSRF guard. */
export function withInstallAuth(request: Request, action: AuthHandler): Promise<Response> {
  return installResponse(() => withAuth(request,
    (incoming,context) => installResponse(() => action(incoming,context))));
}

/** Read at most 4096 bytes before parsing, irrespective of Content-Length. */
export async function readInstallBody(request: Request): Promise<unknown> {
  if (new URL(request.url).search
    || !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new InstallError('invalid_request');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new InstallError('invalid_request');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) throw new InstallError('invalid_request', undefined, 413);
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true })
      .decode(Buffer.concat(chunks, size))) as unknown;
  } catch (error) {
    if (error instanceof InstallError) throw error;
    throw new InstallError('invalid_request');
  } finally { await reader.cancel().catch(() => undefined); }
}

export async function assertEmptyRequest(request: Request): Promise<void> {
  if (new URL(request.url).search) throw new InstallError('invalid_request');
  // Next supplies an empty stream even for bodyless DELETE; stream presence is not a body.
  const reader = request.body?.getReader();
  if (!reader) return;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) return;
      if (value.byteLength) throw new InstallError('invalid_request');
    }
  } finally { await reader.cancel().catch(() => undefined); }
}

export function assertCreationOrigin(request: Request, baseUrl: string): void {
  const supplied = request.headers.get('origin');
  const expected = supplied ? validateInstallOrigin(supplied) : new URL(request.url).origin;
  if (expected !== baseUrl) throw new InstallError('origin_mismatch');
}

/** Only one client-key Bearer can confirm; alternate credentials cannot override it. */
export function requireInstallKey(request: Request) {
  if (request.headers.has('x-api-key')
    || !/^Bearer ar-[a-f0-9]{32}$/i.test(request.headers.get('authorization') ?? '')) {
    throw new InstallError('authentication_error');
  }
  const result = authorizeClientRequest(request);
  if (!result.ok) throw new InstallError(result.response.status >= 500
    ? 'installation_failed' : 'authentication_error');
  return result.apiKey;
}

export { ok };
