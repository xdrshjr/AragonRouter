import { ok } from '@/lib/api-helpers';
import { speak } from '@/lib/media/gateway';
import { describeAsset } from '@/lib/media/view';
import { readMediaBody, withMediaCaller } from '../../_shared';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SPEECH_PATH = '/api/v1/media/audio/speech';

/**
 * Synthesise speech (spec §5.7.C).
 *
 * `response: 'url'` (the default) buffers the audio into an asset and answers with a JSON
 * envelope. `response: 'stream'` answers with the audio itself, built by the gateway: it is
 * only returned once the first audio frame exists, so a failure before that is still a
 * normal JSON error, and one after it can only cut the stream.
 *
 * @returns `200 {data: {asset, voice, durationMs}}` or `200 audio/mpeg`.
 */
export async function POST(request: Request): Promise<Response> {
  return withMediaCaller(request, 'audio.speech', async (caller) => {
    const body = await readMediaBody(request);
    const result = await speak({ caller, body, path: SPEECH_PATH, signal: request.signal });
    if (result.mode === 'stream') return result.response;
    return ok({
      asset: describeAsset(result.asset),
      voice: result.voice,
      durationMs: result.durationMs,
    });
  }, { allowPass: true });
}
