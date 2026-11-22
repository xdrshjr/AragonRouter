import { isSecureRequest } from '@/lib/auth';
import { normalizeDocOrigin } from '@/shared/api-docs/install-command';

export interface OriginInput {
  /** `config.capability.publicOrigin`: when set it wins and the request headers are ignored. */
  publicOrigin: string;
  request: Request;
}

const LOOPBACK_HOST = /^(localhost|127(\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(:\d+)?$/i;

/**
 * The origin the cards print (spec CA 5.7): the configured public origin, else the request's
 * `Host` with the scheme the proxy reported. `null` when neither yields a valid origin; the
 * caller then sends no card, because a card with a wrong URL is worse than no card.
 */
export function resolveOrigin(input: OriginInput): string | null {
  try {
    if (input.publicOrigin) return normalizeDocOrigin(input.publicOrigin);
    const host = input.request.headers.get('host')?.trim() ?? '';
    if (host.length === 0 || /[\s/\\?#@]/.test(host)) return null;
    const scheme = isSecureRequest(input.request) ? 'https' : 'http';
    return normalizeDocOrigin(`${scheme}://${host}`);
  } catch {
    return null;
  }
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    return LOOPBACK_HOST.test(new URL(origin).host);
  } catch {
    return false;
  }
}

/** Plain HTTP to anything but the local machine: the pass would travel in the clear. */
export function isInsecureOrigin(origin: string): boolean {
  return origin.startsWith('http://') && !isLoopbackOrigin(origin);
}
