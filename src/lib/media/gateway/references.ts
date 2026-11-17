/**
 * Reference images and frames of a generation request (spec §5.7.A, RV-10).
 *
 * A request may name a picture three ways: a public `http(s)` URL, a `data:` URI, or a
 * *site asset* - `/api/v1/media/assets/<id>`, the URL of something the caller already made.
 * The third is the main workflow of image-to-video ("use the picture I just generated as the
 * first frame") and the upstream cannot fetch it: it is an authenticated relative path. So
 * the gateway resolves it itself - ownership check, read the file, inline it as a `data:`
 * URI - without touching the network. It runs once, for the image and the video path alike.
 *
 * Only the asset form is rewritten here. URLs and `data:` URIs are validated by the adapter's
 * `normalize` (SSRF guard, magic-byte sniff), so the rules exist in one place each.
 *
 * A video frame has one more rule (RW-9): the video upstream refuses a picture of the wrong
 * size only after the paid task was created, so a site asset - whose dimensions the library
 * already knows - is checked before anything is sent. A URL's size is unknowable without
 * fetching it and is left to the upstream.
 */

import { MediaAssetNotFoundError, MediaValidationError } from '../errors';
import { VIDEO_MAX_IMAGES } from '../limits';
import { getLiveAsset } from '../assets/repository';
import { readAssetBytes } from '../assets/serve';
import { ownsRecord } from '../ownership';
import type { MediaAssetRow, MediaCaller } from '../types';

/** Largest asset the gateway will inline. A constant, not an environment variable. */
export const REFERENCE_INLINE_MAX_BYTES = 8 * 1024 * 1024;

/**
 * What the video upstream accepts of a picture, from the reference implementation
 * (`ark_video_payload._image_data`): each side 300 to 6000 px and width / height between 0.4
 * and 2.5. Its "at most 36 million pixels" is not a separate rule here: with both sides at
 * most 6000 px the largest picture is exactly 36 million.
 */
export const FRAME_MIN_SIDE_PX = 300;
export const FRAME_MAX_SIDE_PX = 6000;
export const FRAME_MIN_ASPECT = 0.4;
export const FRAME_MAX_ASPECT = 2.5;

const ASSET_REFERENCE_PATTERN = /^\/api\/v1\/media\/assets\/([0-9a-f-]{36})$/;
const INLINEABLE_MIMES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp']);

/** How a reference is recorded in `params_json`: never as base64. */
export type StoredReference =
  | { type: 'url'; url: string }
  | { type: 'asset'; id: string }
  | { type: 'inline'; bytes: number; mime: string };

export interface ResolvedReference {
  /** What goes to the adapter: a URL or a `data:` URI. */
  wire: string;
  stored: StoredReference;
}

const DATA_URI_PATTERN = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/is;

/** The `stored` form of a reference that is not a site asset. */
function describeExternal(value: string): StoredReference {
  const inline = DATA_URI_PATTERN.exec(value);
  if (!inline) return { type: 'url', url: value.slice(0, 512) };
  const payload = inline[2] ?? '';
  // `endsWith`, not an unanchored `/=+$/`: on a client-sized run of `=` followed by one other
  // character that regex backtracks quadratically and freezes the event loop.
  const paddingLength = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  return {
    type: 'inline',
    bytes: Math.floor((payload.length * 3) / 4) - paddingLength,
    mime: (inline[1] ?? '').toLowerCase(),
  };
}

/** How a reference is resolved for the capability that will use it. */
export interface ResolveReferenceOptions {
  /** Refuse a site image the video upstream would refuse (RW-9). Off for an image reference. */
  checksFrameSize?: boolean;
}

/** The human reason a picture of this size cannot be a video frame, or `null` when it can. */
function describeFrameSizeProblem(width: number, height: number): string | null {
  const isSideInRange = (side: number): boolean =>
    side >= FRAME_MIN_SIDE_PX && side <= FRAME_MAX_SIDE_PX;
  const actual = `this one is ${width} x ${height}`;
  if (!isSideInRange(width) || !isSideInRange(height)) {
    const range = `${FRAME_MIN_SIDE_PX} to ${FRAME_MAX_SIDE_PX} px`;
    return `a video frame must be ${range} on each side (${actual})`;
  }
  const aspect = width / height;
  if (aspect < FRAME_MIN_ASPECT || aspect > FRAME_MAX_ASPECT) {
    const range = `${FRAME_MIN_ASPECT} to ${FRAME_MAX_ASPECT}`;
    return `a video frame's width divided by its height must be ${range} (${actual})`;
  }
  return null;
}

/**
 * Judge a site asset against the video frame rules from the size the library recorded when
 * it was stored. A size the sniffer could not read (`null`) is let through to the upstream.
 */
function assertFrameSize(asset: MediaAssetRow, field: string): void {
  if (asset.width === null || asset.height === null) return;
  const problem = describeFrameSizeProblem(asset.width, asset.height);
  if (problem !== null) throw new MediaValidationError(problem, 'invalid_request', field);
}

function unavailableReference(field: string): MediaValidationError {
  const message = 'the referenced asset is not available';
  return new MediaValidationError(message, 'invalid_request', field);
}

/**
 * Read the file of a reference. Whatever goes wrong is the request field's problem (a 400
 * naming it), not a 404 on a resource the client never asked for: a file missing from this
 * host's disk and an oversize file read the same as any other unusable reference.
 */
async function readReferenceBytes(asset: MediaAssetRow, field: string): Promise<Uint8Array> {
  try {
    return await readAssetBytes(asset, REFERENCE_INLINE_MAX_BYTES);
  } catch (error) {
    if (error instanceof MediaAssetNotFoundError) throw unavailableReference(field);
    if (error instanceof MediaValidationError && error.field === undefined) {
      throw new MediaValidationError(error.message, error.code, field);
    }
    throw error;
  }
}

async function inlineAsset(
  caller: MediaCaller,
  id: string,
  field: string,
  options: ResolveReferenceOptions,
): Promise<ResolvedReference> {
  const asset = getLiveAsset(id);
  // Somebody else's asset and a missing one answer alike: a 400 on a request field, not a
  // 404 on a resource, so the answer is not an existence oracle (RV-10).
  if (!asset || !ownsRecord(caller, asset)) throw unavailableReference(field);
  if (asset.kind !== 'image' || !INLINEABLE_MIMES.has(asset.mime)) {
    throw new MediaValidationError(
      'the referenced asset must be a PNG, JPEG or WebP image',
      'invalid_request',
      field,
    );
  }
  if (options.checksFrameSize) assertFrameSize(asset, field);
  const bytes = await readReferenceBytes(asset, field);
  const wire = `data:${asset.mime};base64,${Buffer.from(bytes).toString('base64')}`;
  return { wire, stored: { type: 'asset', id } };
}

/**
 * Resolve one reference field.
 *
 * @throws MediaValidationError (`invalid_request`, naming `field`) for a non-string value, a
 *   relative path that is not a site asset, an asset the caller cannot use, or - with
 *   `checksFrameSize` - a site image whose size no video frame may have.
 */
export async function resolveReference(
  caller: MediaCaller,
  field: string,
  value: unknown,
  options: ResolveReferenceOptions = {},
): Promise<ResolvedReference> {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new MediaValidationError('must be a non-empty string', 'invalid_request', field);
  }
  const text = value.trim();
  const asset = ASSET_REFERENCE_PATTERN.exec(text);
  if (asset?.[1]) return inlineAsset(caller, asset[1], field, options);
  if (text.startsWith('/')) {
    throw new MediaValidationError('not a valid image reference', 'invalid_request', field);
  }
  return { wire: text, stored: describeExternal(text) };
}

/** Resolve a list of references (`referenceImageUrls`); `undefined` means none. */
export async function resolveReferenceList(
  caller: MediaCaller,
  field: string,
  values: unknown,
  options: ResolveReferenceOptions = {},
): Promise<ResolvedReference[]> {
  if (values === undefined || values === null) return [];
  if (!Array.isArray(values)) {
    throw new MediaValidationError('must be an array', 'invalid_request', field);
  }
  // Judged here as well as in the adapter: each entry may start a file read and a base64
  // encode, and the adapter only counts them after all of them have been resolved.
  if (values.length > VIDEO_MAX_IMAGES) {
    const message = `${field} must hold at most ${VIDEO_MAX_IMAGES} images`;
    throw new MediaValidationError(message, 'invalid_request', field);
  }
  return Promise.all(
    values.map((entry, index) =>
      resolveReference(caller, `${field}[${index}]`, entry, options),
    ),
  );
}
