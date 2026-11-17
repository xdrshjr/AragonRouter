import { jsonResponse, ok } from '@/lib/api-helpers';
import {
  createCapabilityCredential,
  createCapabilityCredentials,
  type CredentialAddReport,
} from '@/lib/media/credentials/crud';
import { listCredentials } from '@/lib/media/credentials/repository';
import { MediaValidationError } from '@/lib/media/errors';
import { requireProvider } from '@/lib/media/providers/repository';
import { describeCredential, describeCredentialSummary } from '@/lib/media/view';
import { adminActorOf, readAdminBody, withMediaAdmin } from '../../../capabilities/_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface CredentialsRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * One upstream's credential pool, filtered and paged. Keys are never returned: a row carries
 * a masked `keyHint` only.
 *
 * Query: `status` (`available | cooling | invalid | exhausted | disabled | expired |
 * failed`), `q` (label, mask or note), `sort`, `order` (`asc | desc`), `limit` (default 50,
 * at most 500), `offset`.
 *
 * @returns `200 {data: CredentialDto[], total, summary}` where `total` counts the rows
 *   matching the filters and `summary` counts the whole pool; `404` for an unknown upstream;
 *   `400` for a bad filter.
 */
export async function GET(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming) => {
    const { id } = await context.params;
    requireProvider(id);
    const params = new URL(incoming.url).searchParams;
    const now = Date.now();
    const page = listCredentials(id, {
      status: params.get('status'),
      q: params.get('q'),
      sort: params.get('sort'),
      order: params.get('order'),
      limit: params.get('limit'),
      offset: params.get('offset'),
      now,
    });
    return jsonResponse({
      data: page.data.map((row) => describeCredential(row, now)),
      total: page.total,
      summary: describeCredentialSummary(page.summary),
    });
  });
}

function describeAddReport(report: CredentialAddReport): Record<string, unknown> {
  return {
    added: report.added,
    duplicates: report.duplicates,
    invalid: report.invalid,
    invalidTotal: report.invalidTotal,
  };
}

/**
 * Add credentials to an upstream's pool: one key, or many at once.
 *
 *  - single: `{key, label?, note?, expiresAt?, rpmLimit?}`
 *  - batch: `{keys: string | string[], labelPrefix?}` - a pasted block (one key per
 *    non-blank, non-`#` line) or a list, at most 500, all or nothing.
 *
 * Keys are de-duplicated by fingerprint, so pasting a key twice is a duplicate and not an
 * error. A key is never echoed; the answer counts what happened and names bad lines by number
 * and reason only.
 *
 * @returns `201 {data: {added, duplicates, invalid: [{line, reason}], invalidTotal}}`; `404`
 *   for an unknown upstream; `400` for a bad field, a body naming both `key` and `keys`, or
 *   a pool that would pass its 500-key capacity.
 */
export async function POST(request: Request, context: CredentialsRouteContext): Promise<Response> {
  return withMediaAdmin(request, async (incoming, auth) => {
    const { id } = await context.params;
    const body = await readAdminBody(incoming);
    const hasBatch = body.keys !== undefined;
    if (hasBatch && body.key !== undefined) {
      throw new MediaValidationError('send either key or keys, not both', 'invalid_request');
    }
    const action = { actor: adminActorOf(auth) };
    const report = hasBatch
      ? createCapabilityCredentials(
          id,
          { keys: body.keys, labelPrefix: body.labelPrefix, enabled: body.enabled },
          action,
        )
      : createCapabilityCredential(
          id,
          {
            key: body.key,
            label: body.label,
            note: body.note,
            expiresAt: body.expiresAt,
            rpmLimit: body.rpmLimit,
            enabled: body.enabled,
          },
          action,
        );
    return ok(describeAddReport(report), 201);
  });
}
