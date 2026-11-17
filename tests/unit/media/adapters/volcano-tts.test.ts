import { describe, expect, it } from 'vitest';
import {
  createSpeechFrameDecoder,
  findSpeechFailure,
  parseSpeechFrame,
} from '@/lib/media/adapters/ndjson';
import type { SpeechFrame } from '@/lib/media/adapters/ndjson';
import {
  decodeSpeechFrames,
  toSpeechRate,
  volcanoTtsAdapter,
} from '@/lib/media/adapters/volcano-tts';
import {
  DEFAULT_VOICE_BY_GENERATION,
  generationOfVoice,
  probeVoiceFor,
  TTS_RESOURCE_IDS,
  TTS_VOICES,
  voicesForResource,
  VOICE_ID_PATTERN,
} from '@/lib/media/adapters/volcano-tts-voices';
import { AdapterContractError } from '@/lib/media/errors';
import { limitsFor } from '@/lib/media/limits';
import { authHeadersFor, requirePreset } from '@/lib/media/presets';
import { catchError, makeContext, parseBody, SECRET, textResponse } from './helpers';

const CONNECT_ID = '3f2a9c1e-7b64-4d0a-9e55-0a1b2c3d4e5f';
const V2 = makeContext({ params: { resourceId: 'seed-tts-2.0' }, connectId: CONNECT_ID });
const V1 = makeContext({ params: { resourceId: 'seed-tts-1.0' }, connectId: CONNECT_ID });

const frame = (code: unknown, audio?: string) =>
  JSON.stringify({ code, message: code === 0 ? 'ok' : 'x', ...(audio === undefined ? {} : { data: Buffer.from(audio).toString('base64') }) });

describe('volcano tts request', () => {
  it('posts_to_the_v3_unidirectional_endpoint_with_the_three_headers', () => {
    const input = volcanoTtsAdapter.normalize({ text: 'hello' }, V2);
    const request = volcanoTtsAdapter.buildRequest(input, V2);
    expect(request.method).toBe('POST');
    expect(request.path).toBe('/api/v3/tts/unidirectional');
    expect(request.headers).toEqual({
      'X-Api-Key': SECRET,
      'X-Api-Resource-Id': 'seed-tts-2.0',
      'X-Api-Connect-Id': CONNECT_ID,
      'Content-Type': 'application/json',
    });
    expect(request.headers).not.toHaveProperty('Authorization');
  });

  it('pins_the_output_to_mp3_at_24khz_and_nests_the_request_as_the_reference_does', () => {
    const input = volcanoTtsAdapter.normalize({ text: 'hello', voice: 'zh_female_vv_uranus_bigtts' }, V2);
    const body = parseBody(volcanoTtsAdapter.buildRequest(input, V2));
    expect(body).toEqual({
      user: { uid: 'user_3f2a9c1e' },
      req_params: {
        text: 'hello',
        speaker: 'zh_female_vv_uranus_bigtts',
        audio_params: { format: 'mp3', sample_rate: 24000, speech_rate: 0 },
      },
    });
  });

  it('refuses_to_build_without_the_connect_id_the_caller_must_supply', () => {
    const input = volcanoTtsAdapter.normalize({ text: 'hello' }, V2);
    expect(() => volcanoTtsAdapter.buildRequest(input, makeContext({ params: {} }))).toThrow(
      /connectId/,
    );
  });

  it('shapes_the_resource_id_header_from_the_instance_params_in_one_place', () => {
    const preset = requirePreset('volcano-tts');
    expect(authHeadersFor(preset, 'k', { resourceId: 'seed-tts-1.0-concurr' })).toEqual({
      'X-Api-Key': 'k',
      'X-Api-Resource-Id': 'seed-tts-1.0-concurr',
    });
    expect(authHeadersFor(preset, 'k')['X-Api-Resource-Id']).toBe('seed-tts-2.0');
  });
});

describe('speech rate', () => {
  it.each([
    [1, 0],
    [1.5, 50],
    [2, 100],
    [0.5, -50],
    [0.75, -25],
    [1.234, 23],
  ])('maps_speed_%s_to_rate_%s', (speed, rate) => {
    expect(toSpeechRate(speed)).toBe(rate);
  });

  it('clamps_the_rate_into_minus_50_to_100', () => {
    expect(toSpeechRate(0.1)).toBe(-50);
    expect(toSpeechRate(3)).toBe(100);
    expect(toSpeechRate(10)).toBe(100);
    // Rounding a small negative gives -0, which must not leak into the request.
    expect(Object.is(toSpeechRate(0.9951), 0)).toBe(true);
  });

  it('clamps_the_requested_speed_into_the_usable_range_and_rejects_the_absurd', () => {
    expect(volcanoTtsAdapter.normalize({ text: 'a', speed: 0.2 }, V2).speed).toBe(0.5);
    expect(volcanoTtsAdapter.normalize({ text: 'a', speed: 2.8 }, V2).speed).toBe(2);
    expect(volcanoTtsAdapter.normalize({ text: 'a' }, V2).speed).toBe(1);
    expect(() => volcanoTtsAdapter.normalize({ text: 'a', speed: 0.05 }, V2)).toThrow(AdapterContractError);
    expect(() => volcanoTtsAdapter.normalize({ text: 'a', speed: 3.5 }, V2)).toThrow(AdapterContractError);
    expect(() => volcanoTtsAdapter.normalize({ text: 'a', speed: '1.2' }, V2)).toThrow(AdapterContractError);
    const body = parseBody(
      volcanoTtsAdapter.buildRequest(volcanoTtsAdapter.normalize({ text: 'a', speed: 3 }, V2), V2),
    );
    expect((body.req_params as { audio_params: { speech_rate: number } }).audio_params.speech_rate).toBe(100);
  });
});

describe('speech frames (AC-4)', () => {
  it('concatenates_the_audio_of_frames_coded_0_and_20000000', () => {
    const text = [frame(0, 'AAA'), frame(0, 'BBB'), frame(20000000)].join('\n');
    expect(Buffer.from(decodeSpeechFrames(text)).toString()).toBe('AAABBB');
  });

  it('accepts_the_success_code_as_a_numeric_string', () => {
    const text = [frame('0', 'one'), frame('20000000', 'two')].join('\n');
    expect(Buffer.from(decodeSpeechFrames(text)).toString()).toBe('onetwo');
    expect(parseSpeechFrame(frame('0')).code).toBe(0);
    expect(parseSpeechFrame(frame('45000000')).isSuccess).toBe(false);
  });

  it('tolerates_blank_lines_and_crlf', () => {
    const text = `${frame(0, 'x')}\r\n\r\n${frame(20000000)}\r\n`;
    expect(Buffer.from(decodeSpeechFrames(text)).toString()).toBe('x');
  });

  it('rejects_a_body_that_adds_up_to_no_audio', () => {
    const error = catchError(() => decodeSpeechFrames([frame(0), frame(20000000)].join('\n')));
    expect(error).toBeInstanceOf(AdapterContractError);
    expect((error as AdapterContractError).code).toBe('invalid_provider_response');
    expect(() => decodeSpeechFrames('')).toThrow(AdapterContractError);
  });

  it('rejects_a_failure_code_and_names_only_the_code', () => {
    const text = JSON.stringify({ code: 55000000, message: 'resource ID is mismatched with speaker' });
    const error = catchError(() => decodeSpeechFrames(`${frame(0, 'x')}\n${text}`));
    expect((error as AdapterContractError).code).toBe('invalid_provider_response');
    expect((error as Error).message).toContain('55000000');
    expect((error as Error).message).not.toContain('mismatched');
  });

  const malformed: Array<[string, string]> = [
    ['invalid_json', '{"code":0,'],
    ['a_non_object_line', '[1,2]'],
    ['a_missing_code', JSON.stringify({ data: 'AAAA' })],
    ['a_boolean_code', JSON.stringify({ code: true })],
    ['a_fractional_code', JSON.stringify({ code: 1.5 })],
    ['a_non_string_message', JSON.stringify({ code: 0, message: 5 })],
    ['a_non_string_data', JSON.stringify({ code: 0, data: 7 })],
    ['data_that_is_not_base64', JSON.stringify({ code: 0, data: '@@@@' })],
    ['data_with_bad_padding', JSON.stringify({ code: 0, data: 'AAA' })],
  ];

  it.each(malformed)('rejects_%s_as_an_invalid_provider_response', (_name, line) => {
    const error = catchError(() => decodeSpeechFrames(line));
    expect((error as AdapterContractError).code).toBe('invalid_provider_response');
  });

  it('reports_the_first_failure_frame_for_the_classifier', () => {
    const body = [frame(0, 'x'), JSON.stringify({ code: 40402003, message: 'speaker not found' })].join('\n');
    expect(findSpeechFailure(body)).toEqual({ code: 40402003, message: 'speaker not found' });
    expect(findSpeechFailure([frame(0, 'x'), frame(20000000)].join('\n'))).toBeNull();
    expect(findSpeechFailure('not a frame stream')).toBeNull();
  });

  it('interprets_a_realistic_buffered_answer', () => {
    const answer = [
      '{"code":0,"message":"","data":"SUQz"}',
      '{"code":0,"message":"","data":"BAAA"}',
      '{"code":20000000,"message":"OK","usage":{"text_words":5}}',
    ].join('\n');
    const input = volcanoTtsAdapter.normalize({ text: 'hello' }, V2);
    const output = volcanoTtsAdapter.interpretResponse(textResponse(answer), input, V2);
    expect(Array.from(output.audio)).toEqual([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
  });
});

async function decodeChunks(chunks: Uint8Array[]): Promise<SpeechFrame[]> {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  }).pipeThrough(createSpeechFrameDecoder());
  const frames: SpeechFrame[] = [];
  const reader = stream.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) frames.push(next.value);
  return frames;
}

describe('incremental ndjson decoder', () => {
  const encode = (text: string) => new TextEncoder().encode(text);

  it('rebuilds_a_line_that_is_split_across_chunks', async () => {
    const whole = `${frame(0, 'hello')}\n${frame(20000000)}\n`;
    const cut = 17;
    const frames = await decodeChunks([encode(whole.slice(0, cut)), encode(whole.slice(cut))]);
    expect(frames.map((decoded) => decoded.code)).toEqual([0, 20000000]);
    expect(Buffer.from(frames[0]!.audio ?? []).toString()).toBe('hello');
  });

  it('survives_every_possible_split_point_including_inside_the_newline_boundary', async () => {
    const whole = `${frame('0', 'a')}\n${frame(0, 'b')}\n${frame('20000000')}`;
    const bytes = encode(whole);
    for (let cut = 1; cut < bytes.length; cut += 7) {
      const frames = await decodeChunks([bytes.slice(0, cut), bytes.slice(cut)]);
      expect(frames.map((decoded) => decoded.code)).toEqual([0, 0, 20000000]);
    }
  });

  it('reassembles_a_multi_byte_character_cut_in_the_middle', async () => {
    const line = `${JSON.stringify({ code: 0, message: '语音合成成功', data: 'QQ==' })}\n`;
    const bytes = encode(line);
    const middle = bytes.indexOf(0xe8) + 1;
    const frames = await decodeChunks([bytes.slice(0, middle), bytes.slice(middle)]);
    expect(frames[0]?.message).toBe('语音合成成功');
  });

  it('flushes_a_final_line_that_has_no_trailing_newline', async () => {
    const frames = await decodeChunks([encode(frame(0, 'tail'))]);
    expect(frames).toHaveLength(1);
    expect(frames[0]?.isSuccess).toBe(true);
  });

  it('emits_a_failure_frame_without_decoding_its_payload', async () => {
    const frames = await decodeChunks([encode(`${JSON.stringify({ code: 45000001, message: 'bad' })}\n`)]);
    expect(frames[0]).toMatchObject({ code: 45000001, isSuccess: false, audio: null, message: 'bad' });
  });

  it('errors_the_stream_on_a_malformed_frame', async () => {
    await expect(decodeChunks([encode('{"code":\n')])).rejects.toBeInstanceOf(AdapterContractError);
  });
});

describe('voices and resource generations (AC-4)', () => {
  it('copies_the_reference_catalog_sizes_and_ids', () => {
    const v2 = voicesForResource('seed-tts-2.0');
    const v1 = voicesForResource('seed-tts-1.0');
    expect(v2).toHaveLength(102);
    expect(v1).toHaveLength(40);
    expect(new Set(TTS_VOICES.map((voice) => voice.id)).size).toBe(TTS_VOICES.length);
    expect(v2.map((voice) => voice.id)).toContain('zh_male_shaonianzixin_uranus_bigtts');
    expect(v2.map((voice) => voice.id)).toContain('saturn_zh_female_cancan_tob');
    expect(v1.map((voice) => voice.id)).toContain('zh_female_cancan_mars_bigtts');
  });

  it('filters_the_catalog_by_the_generation_the_resource_serves', () => {
    for (const resourceId of TTS_RESOURCE_IDS) {
      const expected = resourceId === 'seed-tts-2.0' ? '2.0' : '1.0';
      expect(voicesForResource(resourceId).every((voice) => voice.generation === expected)).toBe(true);
    }
    expect(voicesForResource('seed-tts-1.0-concurr')).toEqual(voicesForResource('seed-tts-1.0'));
  });

  it('follows_the_naming_scheme_of_each_generation', () => {
    for (const voice of TTS_VOICES) {
      const looksLike2 = voice.id.endsWith('_uranus_bigtts') || voice.id.startsWith('saturn_');
      expect(voice.generation).toBe(looksLike2 ? '2.0' : '1.0');
      expect(voice.id).toMatch(new RegExp(VOICE_ID_PATTERN));
      expect(voice.language).toBe(voice.id.startsWith('en_') ? 'en-US' : 'zh-CN');
    }
  });

  it('unions_voices_over_ready_instances_in_limits', () => {
    const only2 = limitsFor('tts', [{ preset: 'volcano-tts', params: { resourceId: 'seed-tts-2.0' } }]);
    const both = limitsFor('tts', [
      { preset: 'volcano-tts', params: { resourceId: 'seed-tts-2.0' } },
      { preset: 'volcano-tts', params: { resourceId: 'seed-tts-1.0' } },
    ]);
    expect((only2.voices as unknown[]).length).toBe(102);
    expect((both.voices as unknown[]).length).toBe(142);
    expect(only2.defaultVoice).toBe(DEFAULT_VOICE_BY_GENERATION['2.0']);
    expect(only2.formats).toEqual(['mp3']);
  });

  it('serves_a_voice_only_on_a_resource_of_its_own_generation', () => {
    const v2Voice = volcanoTtsAdapter.normalize({ text: 'a', voice: 'zh_male_shaonianzixin_uranus_bigtts' }, V1);
    expect(volcanoTtsAdapter.supports(v2Voice, V2)).toBe(true);
    expect(volcanoTtsAdapter.supports(v2Voice, V1)).toBe(false);
    const v1Voice = volcanoTtsAdapter.normalize({ text: 'a', voice: 'zh_male_shaonianzixin_moon_bigtts' }, V2);
    expect(volcanoTtsAdapter.supports(v1Voice, V1)).toBe(true);
    expect(volcanoTtsAdapter.supports(v1Voice, V2)).toBe(false);
  });

  it('lets_a_valid_voice_id_outside_the_table_through', () => {
    const input = volcanoTtsAdapter.normalize({ text: 'a', voice: 'zh_female_brand_new_voice' }, V2);
    expect(generationOfVoice(input.voice)).toBeNull();
    expect(volcanoTtsAdapter.supports(input, V2)).toBe(true);
    expect(volcanoTtsAdapter.supports(input, V1)).toBe(true);
  });

  it('infers_the_generation_of_a_new_voice_from_its_naming_line', () => {
    const newer = volcanoTtsAdapter.normalize({ text: 'a', voice: 'zh_female_newcomer_uranus_bigtts' }, V2);
    expect(generationOfVoice(newer.voice)).toBe('2.0');
    expect(volcanoTtsAdapter.supports(newer, V1)).toBe(false);
    expect(generationOfVoice('saturn_zh_male_brand_new_tob')).toBe('2.0');
    expect(generationOfVoice('zh_male_newcomer_moon_bigtts')).toBe('1.0');
  });

  const invalidVoices = ['', 'has space', '../etc', '-leading-dash', 'a'.repeat(129), 'voice;drop', 'vélo'];

  it.each(invalidVoices)('rejects_the_invalid_voice_%j', (voice) => {
    if (voice === '') {
      // A blank voice means "use the default", not an error.
      expect(volcanoTtsAdapter.normalize({ text: 'a', voice }, V2).voice).toBe(DEFAULT_VOICE_BY_GENERATION['2.0']);
      return;
    }
    const error = catchError(() => volcanoTtsAdapter.normalize({ text: 'a', voice }, V2));
    expect((error as AdapterContractError).field).toBe('voice');
  });

  it('defaults_the_voice_from_the_instance_then_from_its_generation', () => {
    const configured = makeContext({ params: { resourceId: 'seed-tts-2.0', defaultVoice: 'zh_female_vv_uranus_bigtts' } });
    expect(volcanoTtsAdapter.normalize({ text: 'a' }, configured).voice).toBe('zh_female_vv_uranus_bigtts');
    expect(volcanoTtsAdapter.normalize({ text: 'a' }, V2).voice).toBe('zh_male_shaonianzixin_uranus_bigtts');
    expect(volcanoTtsAdapter.normalize({ text: 'a' }, V1).voice).toBe('zh_male_shaonianzixin_moon_bigtts');
  });

  it('picks_a_probe_voice_valid_for_each_resource', () => {
    expect(generationOfVoice(probeVoiceFor('seed-tts-2.0'))).toBe('2.0');
    expect(generationOfVoice(probeVoiceFor('seed-tts-1.0'))).toBe('1.0');
    expect(generationOfVoice(probeVoiceFor('seed-tts-1.0-concurr'))).toBe('1.0');
  });
});

describe('speech normalize', () => {
  it('rejects_empty_and_whitespace_only_text', () => {
    for (const text of [undefined, '', '   \n\t']) {
      const error = catchError(() => volcanoTtsAdapter.normalize({ text }, V2));
      expect((error as AdapterContractError).field).toBe('text');
    }
  });

  it('leaves_the_length_limit_to_the_gateway_so_it_can_answer_text_too_long', () => {
    const long = 'a'.repeat(5000);
    expect(volcanoTtsAdapter.normalize({ text: long }, V2).text).toHaveLength(5000);
  });
});
