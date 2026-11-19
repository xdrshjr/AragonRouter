import { normalizeDocOrigin } from '@/shared/api-docs/install-command';
import { normalizeKeyName } from '@/lib/apikeys';
import {
  INSTALL_ERROR_STATUS, INSTALL_TARGETS, INSTALL_TICKET_PATTERN, INSTALL_ID_PATTERN,
  type InstallErrorCode, type InstallInput,
} from '@/shared/skill-install/types';

export class InstallError extends Error {
  readonly status: number;
  constructor(readonly code: InstallErrorCode, readonly retryAfter?: number, status?: number) {
    super(code);
    this.name = 'InstallError';
    this.status = status ?? INSTALL_ERROR_STATUS[code];
  }
}

/** Normalize a credential origin and reject cleartext remote destinations. */
export function validateInstallOrigin(value: unknown): string {
  if (typeof value !== 'string') throw new InstallError('invalid_request');
  let origin: string;
  try { origin = normalizeDocOrigin(value); }
  catch { throw new InstallError('invalid_request'); }
  const url = new URL(origin);
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new InstallError('insecure_origin');
  }
  return origin;
}

/** Reject unexpected properties at the HTTP boundary. */
export function closedObject(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new InstallError('invalid_request');
  }
  return value as Record<string, unknown>;
}

/** Validate the shared creation/redemption binding before any side effect. */
export function validateInstallInput(value: unknown, hasName = true): InstallInput {
  const body = closedObject(value, hasName
    ? ['target', 'locale', 'baseUrl', 'name'] : ['target', 'locale', 'baseUrl']);
  if (!INSTALL_TARGETS.includes(body.target as InstallInput['target'])
    || !['en', 'zh-CN'].includes(String(body.locale))) throw new InstallError('invalid_request');
  let name: string | undefined;
  if (hasName) {
    try { name = normalizeKeyName(body.name ?? `Agent Skill · ${body.target}`); }
    catch { throw new InstallError('invalid_request'); }
  }
  return { target: body.target as InstallInput['target'],
    locale: body.locale as InstallInput['locale'],
    baseUrl: validateInstallOrigin(body.baseUrl), ...(hasName ? { name } : {}) };
}

/** Tickets are strict Bearer credentials; whitespace is not normalized. */
export function validateTicket(value: unknown): string {
  if (typeof value !== 'string' || !INSTALL_TICKET_PATTERN.test(value)) {
    throw new InstallError('invalid_install_ticket');
  }
  return value;
}

export function validateInstallId(value: unknown): string {
  if (typeof value !== 'string' || !INSTALL_ID_PATTERN.test(value)) {
    throw new InstallError('invalid_request');
  }
  return value;
}
