import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb } from '@/lib/db';
import { getProvider } from '@/lib/providers';
import type { ModelRoutePublic } from '@/lib/types';
import {
  UPSTREAM_ANTHROPIC_KEY,
  UPSTREAM_OPENAI_KEY,
  adminHeaders,
  prepareTestEnv,
} from '../test-helpers';
import {
  ANTHROPIC_BASE_CANARY,
  OPENAI_BASE_CANARY,
  at,
  callCreate,
  callDelete,
  callGet,
  callList,
  callPatch,
  callPreview,
  makeProvider,
  makeRoute,
  routeBody,
} from './route-api-fixtures';

/**
 * C-ADMIN-ROUTE-API credential hygiene.
 *
 * A route points at providers; a provider holds the encrypted upstream credential and the
 * `base_url`. Neither may ever appear in an admin response - not on success, not in a
 * validation error, not in a 404 - so this suite sweeps the whole surface and searches the
 * raw response text for the canaries the fixtures installed.
 */
describe('model route API: no credential or base_url is ever echoed', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  /** Everything a route response could leak: both base URLs and both upstream keys. */
  const FORBIDDEN = [ANTHROPIC_BASE_CANARY, OPENAI_BASE_CANARY];
  const CREDENTIALS = [UPSTREAM_ANTHROPIC_KEY, UPSTREAM_OPENAI_KEY];

  function expectClean(text: string, label: string): void {
    for (const canary of FORBIDDEN) {
      expect(text, `${label} leaked ${canary}`).not.toContain(canary);
    }
    for (const secret of CREDENTIALS) {
      expect(text, `${label} leaked an upstream key`).not.toContain(secret);
    }
    // The encrypted blob of `providers.api_key_ciphertext` is base64 of `iv|tag|ct`;
    // no route response should ever mention the column names either.
    expect(text, `${label} mentions api_key`).not.toMatch(/api_key|ciphertext|encrypted/i);
  }

  it('keeps the pool projection free of upstream addresses and keys', async () => {
    const anthropic = makeProvider('anthropic', 'leak-anthropic');
    const openai = makeProvider('openai', 'leak-openai');
    const created = makeRoute({
      publicModelId: 'route-leak',
      description: 'pooled',
      systemPrompt: 'Be brief.',
      targets: [
        { providerId: anthropic.id, upstreamModelId: 'claude-3-5-sonnet' },
        { providerId: openai.id, upstreamModelId: 'gpt-4o-mini' },
      ],
    });
    const headers = adminHeaders();

    const responses: Array<[string, Response]> = [
      ['list', await callList(headers)],
      ['get', await callGet(created.id, headers)],
      ['patch', await callPatch(created.id, { displayName: 'Leak proof' }, headers)],
      ['preview', await callPreview(created.id, headers)],
      ['preview openai', await callPreview(created.id, headers, '?protocol=openai')],
      [
        'create',
        await callCreate(
          {
            publicModelId: 'route-leak-two',
            targets: [{ providerId: anthropic.id, upstreamModelId: 'claude-3-5-haiku' }],
          },
          headers,
        ),
      ],
      ['delete', await callDelete(created.id, headers)],
    ];

    for (const [label, response] of responses) {
      expect(response.status, label).toBeLessThan(500);
      expectClean(await response.text(), label);
    }
  });

  it('keeps error bodies free of upstream material too', async () => {
    const provider = makeProvider('anthropic', 'leak-error');
    const created = makeRoute(routeBody(provider, 'route-leak-error'));
    const headers = adminHeaders();

    const errors: Array<[string, Response]> = [
      ['duplicate', await callCreate(routeBody(provider, 'route-leak-error'), headers)],
      ['missing id', await callGet('no-such-route', headers)],
      ['preview missing id', await callPreview('no-such-route', headers)],
      ['unknown provider', await callCreate(
        {
          publicModelId: 'route-leak-three',
          targets: [{ providerId: 'ghost', upstreamModelId: 'm' }],
        },
        headers,
      )],
      ['empty pool', await callPatch(created.id, { targets: [] }, headers)],
      ['bad strategy', await callPatch(created.id, { strategy: 'magic' }, headers)],
    ];

    for (const [label, response] of errors) {
      expect(response.status, label).toBeGreaterThanOrEqual(400);
      expectClean(await response.text(), label);
    }
  });

  it('never returns the provider row itself, only its label and protocol', async () => {
    const provider = makeProvider('anthropic', 'leak-label');
    const created = makeRoute(routeBody(provider, 'route-leak-label'));
    const response = await callGet(created.id, adminHeaders());
    const body = (await response.json()) as { data: ModelRoutePublic };
    const target = at(body.data.targets, 0);
    // The pool names the provider it points at and nothing else about it.
    expect(Object.keys(target).sort()).toEqual([
      'enabled',
      'id',
      'position',
      'protocol',
      'providerId',
      'providerName',
      'upstreamModelId',
      'weight',
    ]);
    expect(target.providerName).toBe(provider.name);
    // The stored provider still has its credential: it simply never crosses this surface.
    expect(getProvider(provider.id)?.maskedKey).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain(provider.maskedKey);
  });
});
