/**
 * AC-2: each preset's host plus its adapter's path is the endpoint spec section 4 prints,
 * verbatim, and the adapters shape their auth through the preset's one header builder.
 */

import { describe, expect, it } from 'vitest';
import { arkImageAdapter } from '@/lib/media/adapters/ark-image';
import { arkVideoAdapter } from '@/lib/media/adapters/ark-video';
import { freesoundAdapter } from '@/lib/media/adapters/freesound';
import { pexelsAdapter } from '@/lib/media/adapters/pexels';
import { unsplashAdapter } from '@/lib/media/adapters/unsplash';
import { volcanoTtsAdapter } from '@/lib/media/adapters/volcano-tts';
import type { BuiltRequest } from '@/lib/media/adapters/types';
import { authHeadersFor, requirePreset } from '@/lib/media/presets';
import { makeContext, SECRET } from './helpers';

const PARAMS = { resourceId: 'seed-tts-2.0' };
const CTX = makeContext({ params: PARAMS, connectId: '00000000-0000-4000-8000-000000000000' });

function endpoint(presetId: string, request: BuiltRequest): string {
  return `${requirePreset(presetId).defaultBaseUrl}${request.path}`;
}

describe('endpoints and auth headers (spec 4, verbatim)', () => {
  const cases: Array<[string, () => BuiltRequest, string]> = [
    [
      'ark-seedream',
      () => arkImageAdapter.buildRequest(arkImageAdapter.normalize({ prompt: 'x' }, CTX), CTX),
      'https://ark.cn-beijing.volces.com/api/v3/images/generations',
    ],
    [
      'ark-seedance',
      () => arkVideoAdapter.buildRequest(arkVideoAdapter.normalize({ prompt: 'x' }, CTX), CTX),
      'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks',
    ],
    [
      'volcano-tts',
      () => volcanoTtsAdapter.buildRequest(volcanoTtsAdapter.normalize({ text: 'x' }, CTX), CTX),
      'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
    ],
    [
      'unsplash',
      () => unsplashAdapter.buildRequest(unsplashAdapter.normalize({ query: 'x' }, CTX), CTX),
      'https://api.unsplash.com/search/photos',
    ],
    [
      'pexels',
      () => pexelsAdapter.buildRequest(pexelsAdapter.normalize({ query: 'x' }, CTX), CTX),
      'https://api.pexels.com/videos/search',
    ],
    [
      'freesound',
      () => freesoundAdapter.buildRequest(freesoundAdapter.normalize({ query: 'x' }, CTX), CTX),
      'https://freesound.org/apiv2/search/text/',
    ],
  ];

  it.each(cases)('addresses_%s_at_its_documented_endpoint', (presetId, build, expected) => {
    expect(endpoint(presetId, build())).toBe(expected);
  });

  it.each(cases)('shapes_the_auth_of_%s_with_the_presets_header_builder', (presetId, build) => {
    const preset = requirePreset(presetId);
    const headers = build().headers;
    for (const [name, value] of Object.entries(authHeadersFor(preset, SECRET, PARAMS))) {
      expect(headers[name]).toBe(value);
    }
  });

  it('polls_a_seedance_task_at_the_create_endpoint_plus_the_id', () => {
    const poll = arkVideoAdapter.buildPoll!('cgt-abc', CTX);
    expect(endpoint('ark-seedance', poll)).toBe(
      'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/cgt-abc',
    );
    expect(poll.method).toBe('GET');
  });

  it('uses_the_documented_http_methods', () => {
    expect(cases.map(([id, build]) => [id, build().method])).toEqual([
      ['ark-seedream', 'POST'],
      ['ark-seedance', 'POST'],
      ['volcano-tts', 'POST'],
      ['unsplash', 'GET'],
      ['pexels', 'GET'],
      ['freesound', 'GET'],
    ]);
  });

  it('keeps_the_secret_out_of_every_url_and_body', () => {
    for (const [, build] of cases) {
      const request = build();
      expect(request.path).not.toContain(SECRET);
      expect(JSON.stringify(request.query ?? {})).not.toContain(SECRET);
      expect(request.body ?? '').not.toContain(SECRET);
    }
  });
});
