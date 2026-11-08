/**
 * English copy for the two transport messages the UI is allowed to translate.
 *
 * The transport constants themselves stay English forever (they are part of the wire
 * contract, pinned by `tests/ui/pages.test.ts`); `api-error-copy.ts` maps them onto these
 * keys at the display edge. Anything else the server says is shown verbatim.
 */
export const api = {
  'api.sessionExpired': 'Your session has expired. Sign in again.',
  'api.adminRequired':
    'Administrator access required. Ask an administrator to grant your account the admin role.',
} as const;
