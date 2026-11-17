/**
 * An in-process stub of the six media upstreams plus a catalogue "CDN", for the media
 * integration suite (spec §10.1). It listens on 127.0.0.1 on a random port, so the suite runs
 * with `MEDIA_ALLOW_PRIVATE_UPSTREAM=on` (which only opens operator-configured base URLs and
 * artifact URLs an upstream returned - never client-submitted URLs).
 *
 * It speaks just enough of each wire format for the adapters:
 *   ARK images   POST /api/v3/images/generations          (Bearer)
 *   ARK video    POST/GET /api/v3/contents/generations/tasks[/{id}]   (Bearer)
 *   TTS V3       POST /api/v3/tts/unidirectional           (X-Api-Key + resource id), NDJSON frames
 *   Unsplash     GET /search/photos, GET /photos/{id}/download   (Client-ID)
 *   Pexels       GET /videos/search                        (bare key)
 *   Freesound    GET /apiv2/search/text/                   (Token)
 *   CDN          GET /cdn/*.png|mp4|mp3                    (tiny files with real magic numbers)
 *
 * Every request is recorded with the route it hit and the credential it carried (its KIND and
 * its value), so a test can assert "the key reached this host" or "no key reached that one".
 *
 * Failure injection (all opt-in, nothing changes unless a test asks):
 *   enforceAuth       a request whose credential kind or value is wrong answers 401
 *   fault(route, ..)  force a status, a delay, or a stall (headers sent, body never)
 *   hold(route)       park matching requests until the test releases them
 *   failImageCalls    1-based image call numbers that answer 500
 *   echoCredentials   a 401 echoes the credential it was sent, to prove the gateway scrubs it
 */

import { createServer } from 'node:http';

/** 1x1 transparent PNG. */
const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
/** A minimal ISO-BMFF header: a `ftyp` box brand `mp42`, enough to be sniffed as MP4. */
const MP4_BYTES = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypmp42', 'ascii'),
  Buffer.from([0x00, 0x00, 0x00, 0x00]),
  Buffer.from('mp42isom', 'ascii'),
  Buffer.alloc(64, 0),
]);
/** An ID3v2 tag followed by an MPEG frame header: sniffed as MP3. */
const MP3_BYTES = Buffer.concat([
  Buffer.from('ID3', 'ascii'),
  Buffer.from([0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
  Buffer.from([0xff, 0xfb, 0x90, 0x64]),
  Buffer.alloc(128, 0),
]);

/** The three catalogue files, so a test can compare stored bytes with what the CDN served. */
export const FIXTURES = Object.freeze({ png: PNG_BYTES, mp4: MP4_BYTES, mp3: MP3_BYTES });

/** Where the first TTS frame ends; the second frame carries the rest of `MP3_BYTES`. */
export const TTS_FIRST_FRAME_BYTES = 40;

export const SEARCH_PAGES = 5;

export const STUB_KEYS = Object.freeze({
  ark: 'stub-ark-secret-key-0001',
  tts: 'stub-tts-secret-key-0001',
  unsplash: 'stub-unsplash-access-key-0001',
  pexels: 'stub-pexels-secret-key-0001',
  freesound: 'stub-freesound-secret-key-0001',
});

/** The credential kind and value each upstream family accepts while `enforceAuth` is on. */
const AUTH_RULES = Object.freeze({
  ark: { kind: 'bearer', key: STUB_KEYS.ark },
  tts: { kind: 'x-api-key', key: STUB_KEYS.tts },
  unsplash: { kind: 'client-id', key: STUB_KEYS.unsplash },
  pexels: { kind: 'bare', key: STUB_KEYS.pexels },
  freesound: { kind: 'token', key: STUB_KEYS.freesound },
});

const TASK_PATH = /^\/api\/v3\/contents\/generations\/tasks\/([A-Za-z0-9_-]+)$/;
const DOWNLOAD_PATH = /^\/photos\/[A-Za-z0-9_-]+\/download$/;
const CDN_PREFIX = '/cdn/';

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

async function readJsonBody(req) {
  return JSON.parse((await readBody(req)) || '{}');
}

/** Which kind of credential a request carried. */
function authKindOf(req) {
  const authorization = req.headers.authorization ?? '';
  if (authorization.startsWith('Bearer ')) return 'bearer';
  if (authorization.startsWith('Client-ID ')) return 'client-id';
  if (authorization.startsWith('Token ')) return 'token';
  if (req.headers['x-api-key']) return 'x-api-key';
  return authorization ? 'bare' : 'none';
}

function credentialOf(req) {
  const authorization = req.headers.authorization ?? '';
  const value = authorization.replace(/^(Bearer|Client-ID|Token)\s+/, '');
  return value || String(req.headers['x-api-key'] ?? '');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ------------------------------------------------------------------ route table */

function cdnFile(path) {
  if (path.endsWith('.png')) return { bytes: PNG_BYTES, type: 'image/png' };
  if (path.endsWith('.mp4')) return { bytes: MP4_BYTES, type: 'video/mp4' };
  return { bytes: MP3_BYTES, type: 'audio/mpeg' };
}

function serveCdn({ res, url }) {
  const { bytes, type } = cdnFile(url.pathname);
  res.writeHead(200, { 'content-type': type, 'content-length': bytes.length });
  res.end(bytes);
}

async function serveImage({ req, res, entry, state, baseUrl }) {
  const body = await readJsonBody(req);
  entry.body = body;
  // ARK answers a probe (an empty prompt) with a free 400: that is how "key accepted" looks.
  if (typeof body.prompt !== 'string' || body.prompt.length === 0) {
    json(res, 400, { error: { code: 'InvalidParameter', message: 'prompt is required' } });
    return;
  }
  state.imageCalls += 1;
  if (state.behavior.failImageCalls.has(state.imageCalls)) {
    json(res, 500, { error: { message: 'stub: induced image failure' } });
    return;
  }
  json(res, 200, { data: [{ url: `${baseUrl}/cdn/image-${state.imageCalls}.png` }] });
}

async function serveVideoCreate({ req, res, entry, state }) {
  entry.body = await readJsonBody(req);
  const id = `task-${state.videoPolls.size + 1}`;
  state.videoPolls.set(id, 0);
  json(res, 200, { id });
}

function serveVideoPoll({ req, res, state, baseUrl }) {
  const id = TASK_PATH.exec(new URL(req.url, baseUrl).pathname)?.[1] ?? '';
  const polls = (state.videoPolls.get(id) ?? 0) + 1;
  state.videoPolls.set(id, polls);
  if (polls <= 1) json(res, 200, { id, status: 'queued' });
  else if (polls <= state.behavior.videoPollsUntilDone) json(res, 200, { id, status: 'running' });
  else {
    const content = { video_url: `${baseUrl}/cdn/video.mp4` };
    json(res, 200, { id, status: 'succeeded', content });
  }
}

function serveVideoList({ res }) {
  json(res, 200, { items: [] });
}

function ttsFrame(bytes) {
  return `${JSON.stringify({ code: 0, data: bytes.toString('base64') })}\n`;
}

async function serveSpeech({ req, res, entry, state }) {
  entry.body = await readJsonBody(req);
  res.writeHead(200, { 'content-type': 'application/json' });
  res.write(ttsFrame(MP3_BYTES.subarray(0, TTS_FIRST_FRAME_BYTES)));
  if (state.behavior.ttsBreakAfterFirstFrame) {
    setTimeout(() => res.destroy(), 20);
    return;
  }
  res.write(ttsFrame(MP3_BYTES.subarray(TTS_FIRST_FRAME_BYTES)));
  res.end(`${JSON.stringify({ code: 20000000, message: 'ok', data: null })}\n`);
}

function pageOf(url) {
  const page = Math.max(1, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1);
  return { page, hasMore: page < SEARCH_PAGES };
}

function photoOf(id, baseUrl) {
  const file = `${baseUrl}/cdn/${id}.png`;
  return {
    id,
    description: `photo ${id}`,
    alt_description: null,
    width: 1200,
    height: 800,
    color: '#336699',
    blur_hash: 'LKO2?U%2Tw=w',
    urls: { raw: file, full: file, regular: file, small: file, thumb: file },
    user: { id: 'u1', name: 'Stub Author', username: 'stubauthor' },
    links: {
      html: `https://unsplash.com/photos/${id}`,
      download_location: `${baseUrl}/photos/${id}/download`,
    },
  };
}

function servePhotos({ res, url, baseUrl }) {
  const { page, hasMore } = pageOf(url);
  const perPage = Number.parseInt(url.searchParams.get('per_page') ?? '20', 10);
  const results = Array.from({ length: Math.min(perPage, 3) }, (_, index) =>
    photoOf(`ph-${page}-${index}`, baseUrl),
  );
  json(res, 200, { total: SEARCH_PAGES * 3, total_pages: hasMore ? SEARCH_PAGES : page, results });
}

function videoOf(id, baseUrl) {
  const file = (name) => `${baseUrl}/cdn/${name}-${id}.mp4`;
  const mp4 = 'video/mp4';
  return {
    id,
    width: 1280,
    height: 720,
    duration: 12,
    image: `${baseUrl}/cdn/thumb-${id}.png`,
    url: `https://www.pexels.com/video/${id}/`,
    user: { name: 'Stub Videographer', url: 'https://www.pexels.com/@stub' },
    video_files: [
      { id: 1, quality: 'hd', file_type: mp4, width: 1280, height: 720, link: file('video') },
      { id: 2, quality: 'sd', file_type: mp4, width: 640, height: 360, link: file('video-sd') },
    ],
  };
}

function serveVideos({ res, url, baseUrl }) {
  const { page, hasMore } = pageOf(url);
  const videos = Array.from({ length: 2 }, (_, index) => videoOf(1000 * page + index, baseUrl));
  json(res, 200, {
    page,
    per_page: 2,
    total_results: SEARCH_PAGES * 2,
    videos,
    next_page: hasMore ? 'next' : undefined,
  });
}

function soundOf(id, baseUrl) {
  return {
    id,
    name: `sound ${id}`,
    description: 'a stub sound',
    username: 'stubsound',
    duration: 3.5,
    previews: {
      'preview-hq-mp3': `${baseUrl}/cdn/sound-${id}-hq.mp3`,
      'preview-lq-mp3': `${baseUrl}/cdn/sound-${id}-lq.mp3`,
    },
    images: { waveform_m: `${baseUrl}/cdn/wave-${id}.png` },
    license: 'https://creativecommons.org/publicdomain/zero/1.0/',
    tags: ['rain', 'stub'],
    filesize: 1234,
    type: 'mp3',
    channels: 2,
    bitrate: 128,
    samplerate: 44100,
    num_downloads: 7,
  };
}

function serveSounds({ res, url, baseUrl }) {
  const { page, hasMore } = pageOf(url);
  const results = Array.from({ length: 2 }, (_, index) => soundOf(500 * page + index, baseUrl));
  const next = hasMore ? `${baseUrl}/apiv2/search/text/?page=${page + 1}` : null;
  json(res, 200, { count: SEARCH_PAGES * 2, next, previous: null, results });
}

function serveDownloadLocation({ res, baseUrl }) {
  json(res, 200, { url: `${baseUrl}/cdn/original.png` });
}

const isPost = (path) => (method, actual) => method === 'POST' && actual === path;
const isGet = (path) => (method, actual) => method === 'GET' && actual === path;
const isPath = (path) => (_method, actual) => actual === path;

/** One row per route: how to recognise it, which credential family guards it, how to serve. */
const ROUTES = [
  { key: 'cdn', test: (_m, p) => p.startsWith(CDN_PREFIX), auth: null, serve: serveCdn },
  { key: 'ark-images', test: isPost('/api/v3/images/generations'), auth: 'ark', serve: serveImage },
  {
    key: 'ark-video-create',
    test: isPost('/api/v3/contents/generations/tasks'),
    auth: 'ark',
    serve: serveVideoCreate,
  },
  {
    key: 'ark-video-poll',
    test: (method, path) => method === 'GET' && TASK_PATH.test(path),
    auth: 'ark',
    serve: serveVideoPoll,
  },
  {
    key: 'ark-video-list',
    test: isGet('/api/v3/contents/generations/tasks'),
    auth: 'ark',
    serve: serveVideoList,
  },
  { key: 'tts', test: isPost('/api/v3/tts/unidirectional'), auth: 'tts', serve: serveSpeech },
  { key: 'unsplash', test: isPath('/search/photos'), auth: 'unsplash', serve: servePhotos },
  {
    key: 'download-location',
    test: (_method, path) => DOWNLOAD_PATH.test(path),
    auth: 'unsplash',
    serve: serveDownloadLocation,
  },
  { key: 'pexels', test: isPath('/videos/search'), auth: 'pexels', serve: serveVideos },
  { key: 'freesound', test: isPath('/apiv2/search/text/'), auth: 'freesound', serve: serveSounds },
];

const UNKNOWN_ROUTE = {
  key: 'unknown',
  auth: null,
  serve: ({ res }) => json(res, 404, { error: { message: 'stub: unknown route' } }),
};

function matchRoute(method, path) {
  return ROUTES.find((route) => route.test(method, path)) ?? UNKNOWN_ROUTE;
}

/* ------------------------------------------------------------------ the server */

/**
 * Start the stub.
 *
 * @param {object} [options]
 * @param {number[]} [options.failImageCalls] 1-based ark image call numbers that answer 500.
 * @param {number} [options.videoPollsUntilDone] polls that answer `running` before success.
 * @param {boolean} [options.ttsFailAfterFirstFrame] the TTS stream breaks after one frame.
 * @param {boolean} [options.enforceAuth] answer 401 unless the credential kind and value match.
 * @param {boolean} [options.echoCredentials] let a 401 body echo the credential it was sent.
 */
export async function startMediaStub(options = {}) {
  const state = {
    requests: [],
    imageCalls: 0,
    videoPolls: new Map(),
    faults: [],
    holds: [],
    behavior: {
      failImageCalls: new Set(options.failImageCalls ?? []),
      videoPollsUntilDone: options.videoPollsUntilDone ?? 2,
      ttsBreakAfterFirstFrame: options.ttsFailAfterFirstFrame === true,
      enforceAuth: options.enforceAuth === true,
      echoCredentials: options.echoCredentials === true,
    },
  };
  let baseUrl = '';

  function record(req, routeKey) {
    const entry = {
      method: req.method,
      path: req.url ?? '',
      route: routeKey,
      authKind: authKindOf(req),
      credential: credentialOf(req),
      hasAuthorization: req.headers.authorization !== undefined,
      resourceId: req.headers['x-api-resource-id'] ?? null,
      host: req.headers.host ?? '',
    };
    state.requests.push(entry);
    return entry;
  }

  /** Park the request while a matching `hold` is open; the first arrival wakes the test. */
  async function waitAtHolds(routeKey) {
    const open = state.holds.filter((hold) => hold.route === routeKey);
    for (const hold of open) {
      hold.arrive();
      await hold.gate;
    }
  }

  function takeFault(routeKey) {
    const fault = state.faults.find((entry) => entry.route === routeKey && entry.remaining > 0);
    if (fault) fault.remaining -= 1;
    return fault;
  }

  /** @returns {Promise<boolean>} true when the fault answered (or abandoned) the request */
  async function applyFault(routeKey, req, res) {
    const fault = takeFault(routeKey);
    if (!fault) return false;
    if (fault.delayMs) await sleep(fault.delayMs);
    if (fault.hang === 'before-headers') return true;
    if (fault.hang === 'after-headers') {
      res.writeHead(fault.status ?? 200, { 'content-type': 'application/json' });
      res.flushHeaders();
      return true;
    }
    if (fault.status === undefined) return false;
    const body = typeof fault.body === 'function' ? fault.body(req) : fault.body;
    const answer = body ?? { error: { message: `stub: induced ${fault.status}` } };
    json(res, fault.status, answer, fault.headers);
    return true;
  }

  function isCredentialRefused(route, req) {
    if (!state.behavior.enforceAuth || route.auth === null) return false;
    const rule = AUTH_RULES[route.auth];
    return authKindOf(req) !== rule.kind || credentialOf(req) !== rule.key;
  }

  function refuseCredential(req, res) {
    const sent = req.headers.authorization ?? String(req.headers['x-api-key'] ?? '');
    const detail = state.behavior.echoCredentials ? ` (received ${sent})` : '';
    json(res, 401, { error: { message: `stub: invalid credential${detail}` } });
  }

  async function handle(req, res) {
    const url = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');
    const route = matchRoute(req.method ?? 'GET', url.pathname);
    const entry = record(req, route.key);
    await waitAtHolds(route.key);
    if (await applyFault(route.key, req, res)) return;
    if (isCredentialRefused(route, req)) {
      refuseCredential(req, res);
      return;
    }
    await route.serve({ req, res, url, entry, state, baseUrl });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      json(res, 500, { error: { message: `stub failure: ${error.message}` } });
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;

  return {
    port,
    baseUrl,
    state,
    /** Requests that carried a credential of the given kind. */
    requestsWithAuth: (kind) => state.requests.filter((entry) => entry.authKind === kind),
    /** Requests that hit one route (`ark-images`, `unsplash`, `cdn`, ...). */
    requestsTo: (route) => state.requests.filter((entry) => entry.route === route),
    /**
     * Script the next `times` (default: all) requests of a route.
     * @param {string} route a route key of the table above
     * @param {{status?: number, body?: unknown, headers?: object, delayMs?: number,
     *   hang?: 'before-headers' | 'after-headers', times?: number}} spec
     */
    fault: (route, spec) => {
      state.faults.push({ route, remaining: spec.times ?? Number.POSITIVE_INFINITY, ...spec });
    },
    clearFaults: () => {
      state.faults.length = 0;
    },
    /**
     * Park every request of a route until `release()`; `arrived` settles when one is parked.
     * @param {string} route a route key of the table above
     */
    hold: (route) => {
      let release = () => undefined;
      let arrive = () => undefined;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      const arrived = new Promise((resolve) => {
        arrive = resolve;
      });
      const hold = { route, gate, arrive };
      state.holds.push(hold);
      return {
        arrived,
        release: () => {
          state.holds.splice(state.holds.indexOf(hold), 1);
          release();
        },
      };
    },
    /** Forget requests, counters, scripted faults and open holds (behavior flags stay). */
    reset: () => {
      for (const hold of state.holds) hold.arrive();
      state.requests.length = 0;
      state.imageCalls = 0;
      state.videoPolls.clear();
      state.faults.length = 0;
      state.holds.length = 0;
    },
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve(undefined));
      }),
  };
}

/**
 * A listener that must never be reached: the "foreign origin" of the credential-exfiltration
 * tests (RV-1). It counts connections and records every request with the credential headers it
 * carried, so "zero requests, zero Authorization" is a plain assertion on a real socket.
 */
export async function startCanary() {
  const state = { connections: 0, requests: [] };
  const server = createServer((req, res) => {
    state.requests.push({
      method: req.method,
      path: req.url ?? '',
      authorization: req.headers.authorization ?? null,
      apiKey: req.headers['x-api-key'] ?? null,
    });
    json(res, 200, { url: 'http://canary.invalid/never' });
  });
  server.on('connection', () => {
    state.connections += 1;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    origin: `http://127.0.0.1:${port}`,
    state,
    stop: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve(undefined));
      }),
  };
}
