import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateImages } from '@/lib/media/gateway/generate-image';
import type { MediaCaller } from '@/lib/media/types';
import { addCredential } from '../pool-fixtures';
import { memberCaller } from '../caller-fixtures';
import {
  ARK_IMAGE_PATH,
  HOST,
  closeWorld,
  createImageStub,
  imageProviderAt,
  openWorld,
  quotaUsed,
  readLogRows,
  type GatewayWorld,
  type StubUpstream,
} from './gateway-fixtures';

/**
 * W3-5 e (RT-8): the `model` of an image request must be the model the chosen upstream is
 * configured for. Before, `supports` said yes to anything, so a request naming a model no
 * instance was set up for reached an upstream (and spent its key) all the same.
 */

const DEFAULT_MODEL = 'doubao-seedream-5-0-260128';
const OTHER_MODEL = 'doubao-seedream-4-0-250828';

async function failureOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to fail');
}

function modelsSentTo(stub: StubUpstream, origin: string): string[] {
  return stub
    .callsTo(origin)
    .filter((call) => call.path === ARK_IMAGE_PATH)
    .map((call) => (JSON.parse(call.body ?? '{}') as { model: string }).model);
}

describe('image requests and the model an upstream is configured for', () => {
  let world: GatewayWorld;
  let caller: MediaCaller;

  function generate(stub: StubUpstream, body: Record<string, unknown>) {
    return generateImages({
      caller,
      body: { prompt: 'a red apple', ...body },
      path: '/api/v1/media/images/generations',
      fetchImpl: stub.fetchImpl,
    });
  }

  beforeEach(() => {
    world = openWorld();
    caller = memberCaller();
  });

  afterEach(() => {
    closeWorld(world);
  });

  describe('with one upstream on the default model', () => {
    beforeEach(() => {
      addCredential(imageProviderAt(HOST.canary).id, 'a');
    });

    it('refuses_a_request_for_another_model_before_any_connection_is_made', async () => {
      const stub = createImageStub();

      const error = await failureOf(generate(stub, { model: OTHER_MODEL }));

      expect(error).toMatchObject({ code: 'invalid_request' });
      expect(stub.calls).toHaveLength(0);
    });

    it('refunds_the_unit_and_logs_the_refusal_as_a_400_that_consumed_nothing', async () => {
      await failureOf(generate(createImageStub(), { model: OTHER_MODEL, count: 2 }));

      expect(quotaUsed(caller, 'ai_image')).toBe(0);
      const [row] = readLogRows();
      expect(row).toMatchObject({ status: 400, error: 'invalid_request', capability_units: 0 });
    });

    it('serves_a_request_that_names_the_configured_model', async () => {
      const stub = createImageStub();

      await generate(stub, { model: DEFAULT_MODEL });

      expect(modelsSentTo(stub, HOST.canary)).toEqual([DEFAULT_MODEL]);
    });

    it('serves_a_request_that_names_no_model_exactly_as_before', async () => {
      const stub = createImageStub();

      const result = await generate(stub, {});

      expect(result.model).toBe(DEFAULT_MODEL);
      expect(modelsSentTo(stub, HOST.canary)).toEqual([DEFAULT_MODEL]);
    });
  });

  describe('with two upstreams configured for different models', () => {
    beforeEach(() => {
      addCredential(imageProviderAt(HOST.primary).id, 'a');
      addCredential(
        imageProviderAt(HOST.secondary, { params: { defaultModel: OTHER_MODEL } }).id,
        'b',
      );
    });

    it('routes_a_request_to_the_upstream_that_serves_the_model_it_names', async () => {
      const stub = createImageStub();

      const result = await generate(stub, { model: OTHER_MODEL });

      expect(result.model).toBe(OTHER_MODEL);
      expect(modelsSentTo(stub, HOST.primary)).toEqual([]);
      expect(modelsSentTo(stub, HOST.secondary)).toEqual([OTHER_MODEL]);
    });

    it('routes_a_request_for_the_default_model_to_the_first_upstream_only', async () => {
      const stub = createImageStub();

      await generate(stub, { model: DEFAULT_MODEL });

      expect(modelsSentTo(stub, HOST.primary)).toEqual([DEFAULT_MODEL]);
      expect(modelsSentTo(stub, HOST.secondary)).toEqual([]);
    });

    it('keeps_failing_over_between_both_when_no_model_is_named', async () => {
      const stub = createImageStub((index, call) =>
        index === 0 && call.origin === HOST.primary
          ? new Response('overloaded', { status: 503 })
          : null,
      );

      const result = await generate(stub, {});

      expect(result.model).toBe(OTHER_MODEL);
      expect(modelsSentTo(stub, HOST.primary)).toEqual([DEFAULT_MODEL]);
      expect(modelsSentTo(stub, HOST.secondary)).toEqual([OTHER_MODEL]);
    });

    it('refuses_a_model_that_neither_upstream_is_configured_for', async () => {
      const stub = createImageStub();

      const error = await failureOf(generate(stub, { model: 'ep-20260101-abc' }));

      expect(error).toMatchObject({ code: 'invalid_request' });
      expect(stub.calls).toHaveLength(0);
    });
  });
});
