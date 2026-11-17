/**
 * AC-49, the round trip: the body of every curl example, sent to the REAL route handlers (the
 * unit suite's scripted upstream behind them), is accepted. Together with the golden strings this
 * closes the loop of R-33: an example cannot drift from the API without turning red here.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listMediaCapabilities } from '@/components/console/api';
import {
  SNIPPET_PATHS,
  buildSnippet,
  imageSnippetRequest,
  searchSnippetRequest,
  speechSnippetRequest,
  videoSnippetRequest,
  type SnippetRequest,
} from '@/components/console/media/snippets/snippet-builders';
import {
  initialImageForm,
  initialSpeechForm,
  initialVideoForm,
} from '@/components/console/media/studio-forms';
import {
  readImageLimits,
  readSearchLimits,
  readSpeechLimits,
  readVideoLimits,
} from '@/components/console/media/studio-limits';
import { closeDb } from '@/lib/db';
import {
  beginMediaApiTest,
  makeMember,
  provisionCapability,
  type Account,
  type MediaApiWorld,
} from '../../unit/media/api/fixtures';
import { createMediaHarness, type MediaHarness } from './support/media-harness';

const CONSOLE_ORIGIN = 'http://console.test';

let world: MediaApiWorld;
let harness: MediaHarness;
let member: Account;

beforeAll(() => {
  world = beginMediaApiTest();
  member = makeMember('snippet-member');
  const ids = ['ai_image', 'ai_video', 'tts', 'image_search', 'video_search', 'audio_search'];
  for (const id of ids as Array<Parameters<typeof provisionCapability>[0]>) {
    provisionCapability(id);
  }
});

afterAll(() => {
  world.dispose();
  closeDb();
});

beforeEach(() => {
  world.resetTraffic();
  world.stub.arkOverride = null;
  harness = createMediaHarness(world, member.cookie.cookie ?? null);
  vi.stubGlobal('fetch', harness.fetch);
});

/** The URL and the JSON body a member sends when they paste the curl example. */
function curlCall(request: SnippetRequest): { url: string; body: unknown } {
  const snippet = buildSnippet(request, 'curl', CONSOLE_ORIGIN);
  const rows = snippet.split('\n');
  const url = /^curl -sS -X POST '([^']+)'/.exec(rows[0] ?? '')?.[1];
  const start = rows.indexOf("  --data-binary @- <<'JSON'");
  const end = rows.lastIndexOf('JSON');
  expect(url, 'the curl line names the URL').toBeDefined();
  return { url: url ?? '', body: JSON.parse(rows.slice(start + 1, end).join('\n')) as unknown };
}

async function send(request: SnippetRequest): Promise<Response> {
  const { url, body } = curlCall(request);
  return harness.fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function limitsOf(id: string): Promise<Record<string, unknown>> {
  const capability = (await listMediaCapabilities()).find((entry) => entry.id === id);
  expect(capability?.available, `${id} is available`).toBe(true);
  return capability?.limits ?? {};
}

describe('the example of each tab is a request the gateway accepts', () => {
  it('generates images from the image example', async () => {
    const limits = readImageLimits(await limitsOf('ai_image'));
    const form = { ...initialImageForm(limits), prompt: 'A calm lake at dawn', count: 2 };
    const response = await send(imageSnippetRequest(form, limits));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { assets: unknown[] } };
    expect(body.data.assets).toHaveLength(2);
  });

  it('is refused exactly like the form is when its prompt is still empty', async () => {
    // The control that makes the 200s mean something: this harness does say no.
    const limits = readImageLimits(await limitsOf('ai_image'));
    const response = await send(imageSnippetRequest(initialImageForm(limits), limits));
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      'invalid_request',
    );
  });

  it('accepts a prompt that would break a naive shell quoting', async () => {
    const limits = readImageLimits(await limitsOf('ai_image'));
    const prompt = `it's "quoted" $(echo pwned) \`id\` C:\\temp\\new\nsecond line`;
    const request = imageSnippetRequest({ ...initialImageForm(limits), prompt }, limits);
    expect(curlCall(request).body).toMatchObject({ prompt });
    expect((await send(request)).status).toBe(200);
  });

  it('submits the video example as a job and reads it back on the poll path', async () => {
    const limits = readVideoLimits(await limitsOf('ai_video'));
    const form = { ...initialVideoForm(limits), prompt: 'A fox runs through snow' };
    const response = await send(videoSnippetRequest(form, limits));
    expect(response.status).toBe(202);
    const { data } = (await response.json()) as { data: { job: { id: string } } };
    const pollPath = SNIPPET_PATHS.job.replace('{id}', encodeURIComponent(data.job.id));
    const poll = await harness.fetch(`${CONSOLE_ORIGIN}${pollPath}`);
    expect(poll.status).toBe(200);
    const job = ((await poll.json()) as { data: { job: { id: string; status: string } } }).data.job;
    expect(job.id).toBe(data.job.id);
    expect(['queued', 'running', 'succeeded']).toContain(job.status);
  });

  it('synthesizes speech from the voice example', async () => {
    const limits = readSpeechLimits(await limitsOf('tts'));
    const form = { ...initialSpeechForm(limits), text: 'Hello there' };
    const response = await send(speechSnippetRequest(form, limits));
    expect(response.status).toBe(200);
  });

  for (const [kind, capabilityId] of [
    ['images', 'image_search'],
    ['videos', 'video_search'],
    ['sounds', 'audio_search'],
  ] as const) {
    it(`searches ${kind} from the search example`, async () => {
      const limits = readSearchLimits(await limitsOf(capabilityId));
      const request = searchSnippetRequest({ kind, query: 'calm lake', filters: {}, limits });
      expect((await send(request)).status).toBe(200);
    });
  }
});
