import { fail, mapDomainError } from '@/lib/api-helpers';
import { requireProvider, type ActionContext } from '@/lib/provider-credentials';
import type { AuthContext } from '@/lib/types';

/** Route params of every handler under `/providers/:id/credentials`. */
export interface CredentialsRouteContext {
  params: Promise<{ id: string; credentialId?: string }>;
}

/**
 * Run a handler body, mapping the pool's domain errors (400 / 404 / 409) to the C4
 * envelope. Anything unexpected is rethrown for `withAdmin` to answer with a 500.
 */
export async function guardCredentials(
  work: () => Promise<Response> | Response,
): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    const mapped = mapDomainError(error);
    if (mapped) return mapped;
    throw error;
  }
}

/** The timeline actor of an admin request: `admin:<userId>`. */
export function actionContext(auth: AuthContext): ActionContext {
  return { actor: `admin:${auth.user.id}` };
}

/** 404 unless the provider exists; credentials of another provider are never revealed. */
export function ensureProvider(providerId: string): Response | null {
  try {
    requireProvider(providerId);
    return null;
  } catch {
    return fail('provider not found', 404);
  }
}
