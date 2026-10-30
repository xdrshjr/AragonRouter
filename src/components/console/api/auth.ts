import {
  type AuthStatePayload,
  type CaptchaChallengePublic,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterInput,
  type UserPublic,
} from '@/components/console/types';
import { ApiError, authRequest, unwrapData } from './transport';

/**
 * C-AUTH-WIRE / C-CAPTCHA: the account scope, reachable by guests.
 *
 * These are the only calls for which a 401 means "wrong credentials" instead of "the
 * session is gone" (see the transport's 401 policy), which is why they live on their own
 * prefix and their own file: signing in with a bad password must never make the shell
 * think the session expired.
 */

/** The captcha answer travels in the same body as the credentials; cap its length. */
const MAX_CAPTCHA_ANSWER_LENGTH = 16;

/** Validate the shape of a `UserPublic` before the shell trusts it for identity. */
function normalizeUser(raw: unknown): UserPublic | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') {
    throw new ApiError('The server returned an unexpected user shape.', 0, 'protocol');
  }
  const record = raw as Record<string, unknown>;
  const role = record.role;
  if (typeof record.id !== 'string' || typeof record.username !== 'string') {
    throw new ApiError('The server returned an unexpected user shape.', 0, 'protocol');
  }
  if (role !== 'admin' && role !== 'member') {
    throw new ApiError('The server returned an unexpected user shape.', 0, 'protocol');
  }
  return raw as UserPublic;
}

/**
 * C-AUTH-WIRE: read the console's identity.
 *
 * Answers for guests too (`user: null`), which is why the shell can render for
 * everybody. `registration.enabled` rides along because the sign-in dialog needs
 * it before anybody is signed in and must not call the admin-only settings route.
 */
export async function fetchAuthState(signal?: AbortSignal): Promise<AuthStatePayload> {
  const payload = await authRequest('/session', { signal });
  const data = unwrapData<{ user?: unknown; registration?: { enabled?: unknown } }>(payload);
  if (data === null || typeof data !== 'object') {
    throw new ApiError('The server returned an unexpected session shape.', 0, 'protocol');
  }
  return {
    user: normalizeUser(data.user),
    registration: { enabled: data.registration?.enabled === true },
  };
}

/** C-CAPTCHA: mint a challenge. The answer lives only inside the returned image. */
export async function fetchCaptcha(signal?: AbortSignal): Promise<CaptchaChallengePublic> {
  const payload = await authRequest('/captcha', { signal });
  const data = unwrapData<Partial<CaptchaChallengePublic>>(payload);
  if (
    typeof data?.challengeId !== 'string' ||
    data.challengeId.length === 0 ||
    typeof data.imageDataUrl !== 'string' ||
    !data.imageDataUrl.startsWith('data:image/svg+xml')
  ) {
    throw new ApiError('The server returned an unusable captcha challenge.', 0, 'protocol');
  }
  return {
    challengeId: data.challengeId,
    imageDataUrl: data.imageDataUrl,
    expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : '',
  };
}

/** Shared body builder: the answer is normalised the way the server compares it. */
function buildCredentialBody(input: LoginInput | RegisterInput): Record<string, unknown> {
  const captchaAnswer = input.captchaAnswer
    .trim()
    .toUpperCase()
    .slice(0, MAX_CAPTCHA_ANSWER_LENGTH);
  return {
    username: input.username.trim(),
    password: input.password,
    challengeId: input.challengeId.trim(),
    captchaAnswer,
  };
}

/** C-AUTH-WIRE: `POST /api/auth/login` - username, password and one captcha. */
export async function login(input: LoginInput, signal?: AbortSignal): Promise<UserPublic> {
  const body = buildCredentialBody(input);
  const payload = await authRequest('/login', { method: 'POST', body, signal });
  const user = normalizeUser(unwrapData<{ user?: unknown }>(payload)?.user);
  if (!user) {
    throw new ApiError('The server accepted the sign-in but sent no account.', 0, 'protocol');
  }
  return user;
}

/** C-AUTH-WIRE: `POST /api/auth/register` - creates a `member` and signs it in. */
export async function register(input: RegisterInput, signal?: AbortSignal): Promise<UserPublic> {
  const body = buildCredentialBody(input);
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (displayName.length > 0) body.displayName = displayName;
  const payload = await authRequest('/register', { method: 'POST', body, signal });
  const user = normalizeUser(unwrapData<{ user?: unknown }>(payload)?.user);
  if (!user) {
    throw new ApiError('The account was created but no account was returned.', 0, 'protocol');
  }
  return user;
}

/** C-AUTH-WIRE: `POST /api/auth/logout` - revokes the row and clears the cookie. */
export async function logout(signal?: AbortSignal): Promise<void> {
  await authRequest('/logout', { method: 'POST', signal });
}

/** C-AUTH-WIRE: `POST /api/auth/password` - authenticated by the session cookie. */
export async function changePassword(
  input: ChangePasswordInput,
  signal?: AbortSignal,
): Promise<void> {
  const body = { currentPassword: input.currentPassword, newPassword: input.newPassword };
  await authRequest('/password', { method: 'POST', body, signal });
}
