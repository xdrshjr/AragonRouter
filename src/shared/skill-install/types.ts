import type { AgentTarget } from '@/shared/api-docs/types';
import type { Locale } from '@/i18n/types';

export const INSTALL_TARGETS = ['codex', 'claude', 'cursor', 'generic'] as const;
export const INSTALL_STATES = ['issued', 'claimed', 'completed', 'expired', 'revoked'] as const;
export type InstallStatus = typeof INSTALL_STATES[number];
export const INSTALL_TTL_MS = 600_000;
export const INSTALL_TICKET_PATTERN = /^[a-f0-9]{32}\.[A-Za-z0-9_-]{43}$/;
export const INSTALL_ID_PATTERN = /^[a-f0-9]{32}$/;
export const INSTALL_ERROR_STATUS = {
  invalid_request: 400, insecure_origin: 400, origin_mismatch: 400,
  invalid_install_ticket: 401, authentication_error: 401, installation_expired: 410,
  installation_unavailable: 410, installation_mismatch: 409, install_limit_reached: 429,
  installation_not_found: 404, installation_failed: 500,
} as const;
export type InstallErrorCode = keyof typeof INSTALL_ERROR_STATUS;

export interface InstallSummary {
  id: string;
  target: AgentTarget;
  locale: Locale;
  baseUrl: string;
  name: string;
  status: InstallStatus;
  serverNow: string;
  createdAt: string;
  expiresAt: string;
  claimedAt: string | null;
  confirmedAt: string | null;
  key: { id: string; prefix: string; revokedAt: string | null } | null;
}

/** Only redemption transports this DTO; the console never queries credentials. */
export interface InstallConnection {
  installationId: string;
  target: AgentTarget;
  locale: Locale;
  baseUrl: string;
  apiKey: string;
  keyId: string;
  keyPrefix: string;
  expiresAt: string;
}

export interface InstallInput {
  target: AgentTarget;
  locale: Locale;
  baseUrl: string;
  name?: string;
}

export interface IssuedInstallation {
  installation: InstallSummary;
  ticket: string;
}
