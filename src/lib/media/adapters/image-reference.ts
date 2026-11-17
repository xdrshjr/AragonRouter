/**
 * Validation of a reference image or video frame as an adapter receives it (spec §5.8.1 ③,
 * L-5, RV-10): an `http(s)` URL that passes the SSRF rules, or a `data:image/...;base64`
 * URI whose size and magic bytes agree with what it claims to be.
 *
 * A site-asset reference has already been turned into a `data:` URI by the gateway, so the
 * adapters never see one. Neither the URL nor the payload is ever quoted in an error.
 */

import { invalidRequest } from './wire';
import { validateRemoteUrl } from './url-rules';

/** The reference implementation's per-image ceiling (`ark_video_payload.MAX_IMAGE_BYTES`). */
export const MAX_REFERENCE_IMAGE_BYTES = 30_000_000;

const DATA_URI = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;
const HTTP_URL = /^https?:\/\//i;
/** Enough base64 characters to read the 12 bytes every magic number fits in. */
const MAGIC_BASE64_CHARS = 16;

type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

function hasPrefix(head: Uint8Array, bytes: readonly number[], offset = 0): boolean {
  return bytes.every((byte, index) => head[offset + index] === byte);
}

function sniffImageMime(head: Uint8Array): ImageMime | null {
  if (hasPrefix(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (hasPrefix(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  const isRiff = hasPrefix(head, [0x52, 0x49, 0x46, 0x46]);
  if (isRiff && hasPrefix(head, [0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

/** The decoded size of a base64 string, from its length and padding alone. */
function decodedLength(base64: string): number {
  const padding = base64.length - base64.replace(/=+$/, '').length;
  return (base64.length / 4) * 3 - padding;
}

function validateDataUri(value: string, field: string): string {
  const match = DATA_URI.exec(value);
  const base64 = match?.[2];
  if (!match || base64 === undefined || base64.length % 4 !== 0) {
    throw invalidRequest(`${field} must be a base64 data URI of a JPEG, PNG or WebP image`, field);
  }
  const size = decodedLength(base64);
  if (size <= 0 || size >= MAX_REFERENCE_IMAGE_BYTES) {
    throw invalidRequest(`${field} must be a non-empty image below 30 MB`, field);
  }
  const head = new Uint8Array(Buffer.from(base64.slice(0, MAGIC_BASE64_CHARS), 'base64'));
  if (sniffImageMime(head) !== match[1]) {
    throw invalidRequest(`${field} does not contain the image type it declares`, field);
  }
  return value;
}

/**
 * Validate one reference image and return it unchanged.
 *
 * @param value an `http(s)` URL or a `data:image/...;base64` URI
 * @param field the request field, named in the error
 * @throws AdapterContractError (`invalid_request`) for a malformed or mislabelled data URI
 * @throws RemoteUrlRejectedError when a URL points somewhere the gateway must not go
 */
export function validateImageReference(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw invalidRequest(`${field} must be an http(s) URL or an image data URI`, field);
  }
  if (HTTP_URL.test(value)) {
    validateRemoteUrl(value, { allowPrivate: false, source: 'client', field });
    return value;
  }
  if (value.startsWith('data:')) return validateDataUri(value, field);
  throw invalidRequest(`${field} must be an http(s) URL or an image data URI`, field);
}
