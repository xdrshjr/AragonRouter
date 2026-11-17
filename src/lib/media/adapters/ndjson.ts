/**
 * The Volcano TTS V3 frame protocol (spec §4.3): the answer is newline-delimited JSON, one
 * frame per line, each carrying a business `code` and a base64 slice of the audio.
 *
 * The same parser serves the buffered path (`decodeSpeechFrames` over a whole body) and the
 * streaming path (`createSpeechFrameDecoder`, a TransformStream that tolerates a line being
 * split across network chunks). `0` and `20000000` are the success codes; the second one is
 * the closing frame and carries no audio.
 */

import { invalidResponse, isRecord } from './wire';
import type { JsonRecord } from './wire';

export const SPEECH_SUCCESS_CODES: readonly number[] = [0, 20_000_000];

export interface SpeechFrame {
  code: number;
  isSuccess: boolean;
  /** The upstream's own words; only a failure frame is expected to have one. */
  message: string | null;
  /** The decoded audio slice of a success frame, `null` when the frame carried none. */
  audio: Uint8Array | null;
}

const BASE64_BODY = /^[A-Za-z0-9+/]*={0,2}$/;

function readFrameCode(frame: JsonRecord): number {
  const value = frame.code;
  // The upstream has been seen sending the code as a numeric string.
  const code = typeof value === 'string' && /^-?[0-9]+$/.test(value) ? Number(value) : value;
  if (typeof code !== 'number' || !Number.isInteger(code)) {
    throw invalidResponse('a speech frame has no usable code');
  }
  return code;
}

function decodeBase64(data: string): Uint8Array {
  if (data.length % 4 !== 0 || !BASE64_BODY.test(data)) {
    throw invalidResponse('a speech frame carries malformed audio data');
  }
  return new Uint8Array(Buffer.from(data, 'base64'));
}

function readFrameAudio(frame: JsonRecord): Uint8Array | null {
  const data = frame.data;
  if (data === undefined || data === null || data === '') return null;
  if (typeof data !== 'string') {
    throw invalidResponse('a speech frame carries malformed audio data');
  }
  return decodeBase64(data);
}

/**
 * Parse one frame line.
 *
 * @throws AdapterContractError (`invalid_provider_response`) when the line is not a frame
 */
export function parseSpeechFrame(line: string): SpeechFrame {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    // The parser's message would quote the line; keep upstream content out of errors.
    throw invalidResponse('a speech frame is not valid JSON');
  }
  if (!isRecord(parsed)) throw invalidResponse('a speech frame is not a JSON object');
  const code = readFrameCode(parsed);
  const message = parsed.message;
  if (message !== undefined && typeof message !== 'string') {
    throw invalidResponse('a speech frame carries a malformed message');
  }
  const isSuccess = SPEECH_SUCCESS_CODES.includes(code);
  return {
    code,
    isSuccess,
    message: message ?? null,
    audio: isSuccess ? readFrameAudio(parsed) : null,
  };
}

/** Parse every non-blank line of a buffered body. */
export function parseSpeechFrames(text: string): SpeechFrame[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(parseSpeechFrame);
}

/**
 * The first failure frame of a body, for the classifier (it needs the upstream's wording
 * to tell an unavailable voice from a bad key). `null` when every frame succeeded or the
 * body is not a frame stream.
 */
export function findSpeechFailure(text: string): { code: number; message: string } | null {
  for (const line of text.split('\n')) {
    const failure = tryParseFailure(line.trim());
    if (failure) return failure;
  }
  return null;
}

function tryParseFailure(line: string): { code: number; message: string } | null {
  if (line.length === 0) return null;
  let frame: SpeechFrame;
  try {
    frame = parseSpeechFrame(line);
  } catch {
    // A line that is not a frame is simply not a failure frame.
    return null;
  }
  return frame.isSuccess ? null : { code: frame.code, message: frame.message ?? '' };
}

/**
 * A TransformStream from raw response bytes to frames. A line may end anywhere inside a
 * chunk (or inside a multi-byte character), so bytes are decoded incrementally and the
 * unfinished tail is held until its newline arrives; the final line needs no newline.
 */
export function createSpeechFrameDecoder(): TransformStream<Uint8Array, SpeechFrame> {
  const decoder = new TextDecoder();
  let pending = '';
  return new TransformStream<Uint8Array, SpeechFrame>({
    transform(chunk, controller) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim().length > 0) controller.enqueue(parseSpeechFrame(line.trim()));
      }
    },
    flush(controller) {
      pending += decoder.decode();
      if (pending.trim().length > 0) controller.enqueue(parseSpeechFrame(pending.trim()));
    },
  });
}
