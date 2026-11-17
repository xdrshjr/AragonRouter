/**
 * Seedream image generation on ARK (spec §4.1, `ark_image_service.py`).
 *
 * The request body has exactly six fields - `model`, `prompt`, `size`, `n`,
 * `response_format`, `watermark` - plus `image` (singular, a string) when a reference
 * exists. `n` is always 1: the gateway calls once per requested image, so one failure
 * cannot take a whole batch down (RV-9, a deliberate departure from the reference's legacy
 * path, which sent `count` as `n`).
 */

import { requirePreset, authHeadersFor } from '../presets';
import {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_IMAGE_SIZE,
  IMAGE_SIZES,
  IMAGE_WATERMARK_DEFAULT,
  MODEL_ID_PATTERN,
  PROMPT_MAX_CHARS,
} from '../limits';
import { validateImageReference } from './image-reference';
import type {
  AdapterContext,
  AdapterResponse,
  BuiltRequest,
  CapabilityAdapter,
  ImageGenerationInput,
  ImageGenerationOutput,
} from './types';
import {
  invalidRequest,
  invalidResponse,
  parseJsonRecord,
  pickArray,
  pickString,
  isRecord,
  readBooleanField,
  readChoiceField,
  readOpaqueStringField,
  readTextField,
  requireBody,
} from './wire';
import type { JsonRecord } from './wire';

export const ARK_IMAGE_PRESET_ID = 'ark-seedream';
export const ARK_IMAGE_PATH = '/api/v3/images/generations';

const MODEL_ID_REGEXP = new RegExp(MODEL_ID_PATTERN);

/**
 * The model this instance is set up for: its `defaultModel`, else the preset's default. The one
 * reader both `resolveModel` and `supports` use, so what an instance sends when no model is
 * named and what it accepts when one is named cannot drift apart.
 */
function configuredImageModel(ctx: AdapterContext): string {
  const configured = typeof ctx.params.defaultModel === 'string' ? ctx.params.defaultModel : '';
  return configured || DEFAULT_IMAGE_MODEL;
}

function resolveModel(body: JsonRecord, ctx: AdapterContext): string {
  const requested = readTextField(body, 'model', { maxLength: 128, required: false });
  const model = requested ?? configuredImageModel(ctx);
  if (!MODEL_ID_REGEXP.test(model)) {
    throw invalidRequest('model has an unsupported format', 'model');
  }
  return model;
}

function normalizeImageRequest(raw: unknown, ctx: AdapterContext): ImageGenerationInput {
  const body = requireBody(raw);
  const reference = readOpaqueStringField(body, 'referenceImage');
  const input: ImageGenerationInput = {
    prompt: readTextField(body, 'prompt', { maxLength: PROMPT_MAX_CHARS, required: true }),
    size: readChoiceField(body, 'size', IMAGE_SIZES, DEFAULT_IMAGE_SIZE),
    model: resolveModel(body, ctx),
    watermark: readBooleanField(body, 'watermark', IMAGE_WATERMARK_DEFAULT),
  };
  if (reference !== undefined) {
    input.referenceImage = validateImageReference(reference, 'referenceImage');
  }
  return input;
}

function buildImageBody(input: ImageGenerationInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: input.model,
    prompt: input.prompt,
    size: input.size,
    n: 1,
    response_format: 'url',
    watermark: input.watermark,
  };
  if (input.referenceImage !== undefined) body.image = input.referenceImage;
  return body;
}

function readImageUrl(res: AdapterResponse): string {
  const body = parseJsonRecord(res.body, 'the image response');
  const first = pickArray(body, 'data')?.[0];
  const url = isRecord(first) ? pickString(first, 'url') : null;
  if (url === null) throw invalidResponse('the image response has no data[0].url');
  return url;
}

export const arkImageAdapter: CapabilityAdapter<ImageGenerationInput, ImageGenerationOutput> = {
  presetId: ARK_IMAGE_PRESET_ID,
  normalize: normalizeImageRequest,
  // An instance serves only the model it is configured for: with several instances on
  // different models this is what routes a named model to the one that serves it, and a model
  // nobody is configured for ends as `invalid_request` before any upstream is contacted.
  supports: (input, ctx) => input.model === configuredImageModel(ctx),
  buildRequest(input: ImageGenerationInput, ctx: AdapterContext): BuiltRequest {
    const preset = requirePreset(ARK_IMAGE_PRESET_ID);
    return {
      method: 'POST',
      path: ARK_IMAGE_PATH,
      headers: {
        ...authHeadersFor(preset, ctx.secret, ctx.params),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildImageBody(input)),
    };
  },
  interpretResponse(res: AdapterResponse): ImageGenerationOutput {
    return { url: readImageUrl(res) };
  },
};
