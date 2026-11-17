/**
 * AC-49 (RT-12 / W3-7): the "code examples" of the Studio are built by pure functions, from the
 * request the Studio itself sends, and what they print can be pasted into a terminal.
 *
 * Three layers, because each catches what the others cannot:
 *  - golden strings, 3 languages x 4 tabs, pin the exact text a member copies;
 *  - the quoting round trip (RX-7) parses the body back out of each snippet for hostile prompts;
 *  - a real run of each snippet (bash, Python, Node with the network call replaced) proves the
 *    shell does not expand a prompt and the language really accepts the literal.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  SNIPPET_LANGUAGES,
  SNIPPET_PATHS,
  SNIPPET_PLACEHOLDER_ORIGIN,
  SNIPPET_POLL_SECONDS,
  SNIPPET_SEARCH_PATHS,
  buildSnippet,
  buildVideoPollSnippet,
  countOmittedValues,
  imageSnippetRequest,
  resolveSnippetOrigin,
  searchSnippetRequest,
  speechSnippetRequest,
  videoSnippetRequest,
  type SnippetLanguage,
  type SnippetRequest,
} from '@/components/console/media/snippets/snippet-builders';
import { POLL_MAX_MS } from '@/components/console/media/job-poller';
import {
  buildImageRequest,
  buildSearchRequest,
  buildSpeechRequest,
  buildVideoRequest,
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
import { TERMINAL_STATUSES } from '@/components/console/media/studio-state';

const ORIGIN = 'https://gw.example.test';
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/* ------------------------------------------------------------------ fixtures */

const IMAGE_LIMITS = readImageLimits({
  sizes: ['1024x1024', '2048x2048'],
  defaultSize: '2048x2048',
  maxCount: 4,
  promptMaxChars: 2000,
  maxReferenceImages: 1,
  watermarkDefault: true,
});
const IMAGE_FORM = {
  ...initialImageForm(IMAGE_LIMITS),
  prompt: 'A calm lake at dawn',
  size: '1024x1024',
  count: 2,
  watermark: false,
};

const VIDEO_LIMITS = readVideoLimits({
  models: [
    {
      id: 'video-model-1',
      label: 'Video 1',
      modes: ['description', 'keyframe', 'reference'],
      resolutions: ['720p', '1080p'],
      maxRefImages: 4,
      supportsLastFrame: true,
      supportsCameraFixed: true,
    },
  ],
  duration: { min: 4, max: 12, default: 5 },
  aspectRatios: ['16:9', '9:16'],
});
const VIDEO_FORM = { ...initialVideoForm(VIDEO_LIMITS), prompt: 'A fox runs through snow' };

const SPEECH_LIMITS = readSpeechLimits({
  voices: [{ id: 'voice-a', label: 'Voice A', category: 'general', language: 'en' }],
  defaultVoice: 'voice-a',
  maxChars: 1000,
  speed: { min: 0.5, max: 2, default: 1 },
});
const SPEECH_FORM = { ...initialSpeechForm(SPEECH_LIMITS), text: 'Hello there' };

const SEARCH_LIMITS = readSearchLimits({
  perPage: { default: 20, max: 30 },
  orientations: ['landscape', 'portrait'],
  orderBy: ['relevant'],
});
const SEARCH_INPUT = {
  kind: 'images' as const,
  query: 'calm lake',
  filters: { orientation: 'landscape' },
  limits: SEARCH_LIMITS,
};

type TabName = 'image' | 'video' | 'voice' | 'search';

const REQUESTS: Record<TabName, SnippetRequest> = {
  image: imageSnippetRequest(IMAGE_FORM, IMAGE_LIMITS),
  video: videoSnippetRequest(VIDEO_FORM, VIDEO_LIMITS),
  voice: speechSnippetRequest(SPEECH_FORM, SPEECH_LIMITS),
  search: searchSnippetRequest(SEARCH_INPUT),
};

const PATHS: Record<TabName, string> = {
  image: '/api/v1/media/images/generations',
  video: '/api/v1/media/videos/generations',
  voice: '/api/v1/media/audio/speech',
  search: '/api/v1/media/search/images',
};

/** The JSON body each tab prints, one entry per line (two-space indent). */
const BODIES: Record<TabName, string[]> = {
  image: [
    '{',
    '  "prompt": "A calm lake at dawn",',
    '  "count": 2,',
    '  "watermark": false,',
    '  "size": "1024x1024"',
    '}',
  ],
  video: [
    '{',
    '  "prompt": "A fox runs through snow",',
    '  "model": "video-model-1",',
    '  "mode": "description",',
    '  "duration": 5,',
    '  "resolution": "720p",',
    '  "aspectRatio": "16:9",',
    '  "watermark": false',
    '}',
  ],
  voice: [
    '{',
    '  "text": "Hello there",',
    '  "speed": 1,',
    '  "response": "url",',
    '  "voice": "voice-a"',
    '}',
  ],
  search: [
    '{',
    '  "query": "calm lake",',
    '  "perPage": 20,',
    '  "orientation": "landscape"',
    '}',
  ],
};

function curlGolden(tab: TabName): string {
  return [
    `curl -sS -X POST '${ORIGIN}${PATHS[tab]}' \\`,
    '  -H "Authorization: Bearer $ARAGON_API_KEY" \\',
    "  -H 'Content-Type: application/json' \\",
    "  --data-binary @- <<'JSON'",
    ...BODIES[tab],
    'JSON',
  ].join('\n');
}

function pythonGolden(tab: TabName): string {
  return [
    'import json',
    'import os',
    '',
    'import requests',
    '',
    'payload = json.loads(r"""',
    ...BODIES[tab],
    '""")',
    '',
    'response = requests.post(',
    `    "${ORIGIN}${PATHS[tab]}",`,
    '    headers={"Authorization": "Bearer " + os.environ["ARAGON_API_KEY"]},',
    '    json=payload,',
    '    timeout=300,',
    ')',
    'response.raise_for_status()',
    'print(response.json())',
  ].join('\n');
}

function nodeGolden(tab: TabName): string {
  const [open, ...rest] = BODIES[tab];
  const literal = [`const payload = ${open}`, ...rest.slice(0, -1), '};'];
  return [
    '// Node.js 18 or newer, run as an ES module (for example: node example.mjs).',
    ...literal,
    '',
    `const response = await fetch("${ORIGIN}${PATHS[tab]}", {`,
    '  method: "POST",',
    '  headers: {',
    '    "Authorization": "Bearer " + process.env.ARAGON_API_KEY,',
    '    "Content-Type": "application/json",',
    '  },',
    '  body: JSON.stringify(payload),',
    '});',
    'if (!response.ok) throw new Error("HTTP " + response.status + ": " + ' +
      '(await response.text()));',
    'console.log(await response.json());',
  ].join('\n');
}

const GOLDEN: Record<SnippetLanguage, (tab: TabName) => string> = {
  curl: curlGolden,
  python: pythonGolden,
  node: nodeGolden,
};

const TABS: TabName[] = ['image', 'video', 'voice', 'search'];

/* ------------------------------------------------------------------ golden strings */

describe('golden strings: 3 languages x 4 tabs', () => {
  for (const language of SNIPPET_LANGUAGES) {
    for (const tab of TABS) {
      it(`prints the ${language} example of the ${tab} tab exactly`, () => {
        expect(buildSnippet(REQUESTS[tab], language, ORIGIN)).toBe(GOLDEN[language](tab));
      });
    }
  }

  it('lists the three languages in the order the tabs show them', () => {
    expect([...SNIPPET_LANGUAGES]).toEqual(['curl', 'python', 'node']);
  });

  it('prints a GET without a body and a POST without a body', () => {
    const get: SnippetRequest = { method: 'GET', path: '/api/v1/media/jobs/{id}' };
    expect(buildSnippet(get, 'curl', ORIGIN)).toBe(
      [
        `curl -sS '${ORIGIN}/api/v1/media/jobs/{id}' \\`,
        '  -H "Authorization: Bearer $ARAGON_API_KEY"',
      ].join('\n'),
    );
    const post: SnippetRequest = { method: 'POST', path: PATHS.image };
    const python = buildSnippet(post, 'python', ORIGIN);
    expect(python).not.toContain('json.loads');
    expect(python).toContain('requests.post(');
    const node = buildSnippet(post, 'node', ORIGIN);
    expect(node).not.toContain('payload');
    expect(node).not.toContain('Content-Type');
  });
});

/* ------------------------------------------------------------------ the video poll */

describe('the video example polls the job', () => {
  const POLL_GOLDEN: Record<SnippetLanguage, string> = {
    curl: [
      "JOB_ID='<data.job.id from the submit response>'",
      `curl -sS "${ORIGIN}/api/v1/media/jobs/$JOB_ID" \\`,
      '  -H "Authorization: Bearer $ARAGON_API_KEY"',
      '# Repeat every 5 s until "status" is succeeded, failed, expired or cancelled.',
      '# On success, data.job.asset.url is the file (same host, same Authorization header).',
    ].join('\n'),
    python: [
      'import os',
      'import time',
      '',
      'import requests',
      '',
      'job_id = "<data.job.id from the submit response>"',
      'terminal = {"succeeded", "failed", "expired", "cancelled"}',
      '',
      'while True:',
      '    response = requests.get(',
      `        "${ORIGIN}/api/v1/media/jobs/" + job_id,`,
      '        headers={"Authorization": "Bearer " + os.environ["ARAGON_API_KEY"]},',
      '        timeout=300,',
      '    )',
      '    response.raise_for_status()',
      '    job = response.json()["data"]["job"]',
      '    print(job["status"], job["phase"])',
      '    if job["status"] in terminal:',
      '        break',
      '    time.sleep(5)',
      '',
      '# On success, job["asset"]["url"] is the file (same host, same Authorization header).',
    ].join('\n'),
    node: [
      '// Node.js 18 or newer, run as an ES module (for example: node poll.mjs).',
      'const jobId = "<data.job.id from the submit response>";',
      'const terminal = ["succeeded", "failed", "expired", "cancelled"];',
      '',
      'let job;',
      'do {',
      `  const response = await fetch("${ORIGIN}/api/v1/media/jobs/" + ` +
        'encodeURIComponent(jobId), {',
      '    headers: { "Authorization": "Bearer " + process.env.ARAGON_API_KEY },',
      '  });',
      '  if (!response.ok) throw new Error("HTTP " + response.status + ": " + ' +
        '(await response.text()));',
      '  job = (await response.json()).data.job;',
      '  console.log(job.status, job.phase);',
      '  if (!terminal.includes(job.status)) ' +
        'await new Promise((resolve) => setTimeout(resolve, 5000));',
      '} while (!terminal.includes(job.status));',
      '',
      '// On success, job.asset.url is the file (same host, same Authorization header).',
    ].join('\n'),
  };

  for (const language of SNIPPET_LANGUAGES) {
    it(`prints the ${language} poll exactly`, () => {
      expect(buildVideoPollSnippet(language, ORIGIN)).toBe(POLL_GOLDEN[language]);
    });
  }

  it('takes the interval from the Studio poller and the end states from the Studio', () => {
    expect(SNIPPET_POLL_SECONDS).toBe(POLL_MAX_MS / 1000);
    for (const language of SNIPPET_LANGUAGES) {
      const text = buildVideoPollSnippet(language, ORIGIN);
      for (const status of TERMINAL_STATUSES) expect(text, language).toContain(status);
      expect(text, language).not.toContain('running');
    }
  });
});

/* ------------------------------------------------------------------ the invariant */

describe('the example body is what the Studio sends', () => {
  it('uses the Studio builders and adds nothing to their output', () => {
    expect(REQUESTS.image.body).toEqual(buildImageRequest(IMAGE_FORM, IMAGE_LIMITS));
    expect(REQUESTS.video.body).toEqual(buildVideoRequest(VIDEO_FORM, VIDEO_LIMITS));
    expect(REQUESTS.voice.body).toEqual(buildSpeechRequest(SPEECH_FORM, SPEECH_LIMITS));
    expect(REQUESTS.search.body).toEqual(buildSearchRequest({ ...SEARCH_INPUT, cursor: null }));
  });

  it('sends every request to the route the Studio client calls', () => {
    for (const tab of TABS) {
      expect(REQUESTS[tab].method, tab).toBe('POST');
      expect(REQUESTS[tab].path, tab).toBe(PATHS[tab]);
    }
  });

  it('follows the selected catalogue kind', () => {
    for (const kind of ['images', 'videos', 'sounds'] as const) {
      const request = searchSnippetRequest({ ...SEARCH_INPUT, kind });
      expect(request.path).toBe(`/api/v1/media/search/${kind}`);
    }
  });
});

describe('the example paths exist in the route tree (R-33)', () => {
  const ENTRIES: Array<{ path: string; method: 'GET' | 'POST' }> = [
    { path: SNIPPET_PATHS.image, method: 'POST' },
    { path: SNIPPET_PATHS.video, method: 'POST' },
    { path: SNIPPET_PATHS.voice, method: 'POST' },
    { path: SNIPPET_PATHS.job, method: 'GET' },
    ...Object.values(SNIPPET_SEARCH_PATHS).map((path) => ({ path, method: 'POST' as const })),
  ];

  function routeFile(path: string): string {
    const relative = path.replace(/^\/api\//, '').replace('{id}', '[id]');
    return join(ROOT, 'src', 'app', 'api', relative, 'route.ts');
  }

  it('covers the six upstream-facing routes and the job read', () => {
    expect(ENTRIES).toHaveLength(7);
    expect(new Set(ENTRIES.map((entry) => entry.path)).size).toBe(7);
  });

  for (const { path, method } of ENTRIES) {
    it(`serves ${method} ${path}`, () => {
      const file = routeFile(path);
      expect(existsSync(file), file).toBe(true);
      expect(readFileSync(file, 'utf8')).toMatch(
        new RegExp(`export\\s+async\\s+function\\s+${method}\\b`),
      );
    });
  }

  it('names no other media path in the printed examples', () => {
    const known = new Set(ENTRIES.map((entry) => entry.path.replace('{id}', '$JOB_ID')));
    for (const language of SNIPPET_LANGUAGES) {
      const texts = [
        ...TABS.map((tab) => buildSnippet(REQUESTS[tab], language, ORIGIN)),
        buildVideoPollSnippet(language, ORIGIN),
      ];
      for (const text of texts) {
        for (const match of text.matchAll(/\/api\/v1\/media\/[A-Za-z0-9/$_]+/g)) {
          const path = match[0].replace(/\/$/, '');
          expect(known.has(path) || path === '/api/v1/media/jobs', `${language}: ${path}`).toBe(
            true,
          );
        }
      }
    }
  });
});

/* ------------------------------------------------------------------ no secrets, no giants */

describe('what an example never contains', () => {
  const KEY_SHAPE = /\bar-[A-Za-z0-9_-]{6,}/;

  it('never prints a key: the Authorization header names the variable only', () => {
    for (const language of SNIPPET_LANGUAGES) {
      const texts = [
        ...TABS.map((tab) => buildSnippet(REQUESTS[tab], language, ORIGIN)),
        buildVideoPollSnippet(language, ORIGIN),
      ];
      for (const text of texts) {
        expect(text, language).not.toMatch(KEY_SHAPE);
        expect(text, language).toMatch(/ARAGON_API_KEY/);
      }
    }
    expect(buildSnippet(REQUESTS.image, 'curl', ORIGIN)).toContain(
      '"Authorization: Bearer $ARAGON_API_KEY"',
    );
  });

  it('names no upstream, provider or public host', () => {
    const forbidden = [
      /seedream|seedance|doubao|volc|bytedance/i,
      /unsplash|pexels|freesound/i,
      /airport|egress|base[_ ]?url/i,
      /https?:\/\/[a-z0-9.-]+\.(?:com|net|org|cn|io)/i,
    ];
    for (const language of SNIPPET_LANGUAGES) {
      const text = [
        ...TABS.map((tab) => buildSnippet(REQUESTS[tab], language, ORIGIN)),
        buildVideoPollSnippet(language, ORIGIN),
      ].join('\n');
      for (const term of forbidden) expect(text, `${language} ${term}`).not.toMatch(term);
    }
  });

  it('replaces an inline data URI longer than 200 characters with <omitted N chars>', () => {
    const dataUri = `data:image/png;base64,${'A'.repeat(5000)}`;
    const shortUri = 'data:image/png;base64,AAAA';
    const request: SnippetRequest = {
      method: 'POST',
      path: PATHS.image,
      body: { prompt: 'x', referenceImage: dataUri, nested: { list: [dataUri, shortUri] } },
    };
    for (const language of SNIPPET_LANGUAGES) {
      const text = buildSnippet(request, language, ORIGIN);
      expect(text, language).toContain(`"<omitted ${dataUri.length} chars>"`);
      expect(text, language).toContain(shortUri);
      expect(text, language).not.toContain('AAAAAAAAAA');
    }
    expect(countOmittedValues(request.body)).toBe(2);
  });

  it('prints a long prompt and a long speech text in full, never as a placeholder', () => {
    // A placeholder would be accepted by the server as the prompt and spend a unit on nothing.
    const prompt = `a lighthouse at dawn, ${'soft light, '.repeat(120)}`.trim();
    const text = 't'.repeat(1234);
    const requests: SnippetRequest[] = [
      { method: 'POST', path: PATHS.image, body: { prompt } },
      { method: 'POST', path: PATHS.voice, body: { text } },
    ];
    for (const language of SNIPPET_LANGUAGES) {
      expect(buildSnippet(requests[0] as SnippetRequest, language, ORIGIN), language).toContain(prompt);
      expect(buildSnippet(requests[1] as SnippetRequest, language, ORIGIN), language).toContain(text);
      for (const request of requests) {
        expect(buildSnippet(request, language, ORIGIN), language).not.toContain('omitted');
      }
    }
    expect(requests.map((request) => countOmittedValues(request.body))).toEqual([0, 0]);
  });

  it('keeps a string of exactly 200 characters and every non-string value', () => {
    const body = { text: 'a'.repeat(200), count: 3, flag: true, none: null };
    const request: SnippetRequest = { method: 'POST', path: PATHS.voice, body };
    const text = buildSnippet(request, 'curl', ORIGIN);
    expect(text).toContain('a'.repeat(200));
    expect(text).not.toContain('omitted');
    expect(countOmittedValues(body)).toBe(0);
    expect(countOmittedValues(undefined)).toBe(0);
  });

  it('measures the omitted length in characters of the original value', () => {
    const dataUri = `data:audio/mpeg;base64,${'b'.repeat(1200)}`;
    const request: SnippetRequest = {
      method: 'POST',
      path: PATHS.voice,
      body: { referenceAudio: dataUri },
    };
    expect(buildSnippet(request, 'node', ORIGIN)).toContain(`"<omitted ${dataUri.length} chars>"`);
  });
});

/* ------------------------------------------------------------------ origin */

describe('the origin printed in an example', () => {
  it('is the placeholder until a real origin is known', () => {
    expect(SNIPPET_PLACEHOLDER_ORIGIN).toBe('https://your-gateway.example');
    expect(resolveSnippetOrigin(undefined)).toBe(SNIPPET_PLACEHOLDER_ORIGIN);
    expect(resolveSnippetOrigin('')).toBe(SNIPPET_PLACEHOLDER_ORIGIN);
    expect(buildSnippet(REQUESTS.image, 'curl', SNIPPET_PLACEHOLDER_ORIGIN)).toContain(
      "'https://your-gateway.example/api/v1/media/images/generations'",
    );
  });

  it('accepts what window.location.origin can be and drops a trailing slash', () => {
    for (const origin of [
      'https://studio.example.test',
      'http://localhost:3000',
      'http://127.0.0.1:8080',
      'https://[::1]:3443',
    ]) {
      expect(resolveSnippetOrigin(origin)).toBe(origin);
    }
    expect(resolveSnippetOrigin('https://studio.example.test/')).toBe(
      'https://studio.example.test',
    );
  });

  it('refuses anything that could leave the quotes it is printed in', () => {
    for (const origin of [
      "https://x.test'; rm -rf ~; '",
      'https://x.test" + evil + "',
      'https://x.test/path',
      'https://user:pass@x.test',
      'javascript:alert(1)',
      'https://x.test\nhttps://y.test',
      'https://$(id).test',
    ]) {
      expect(resolveSnippetOrigin(origin), origin).toBe(SNIPPET_PLACEHOLDER_ORIGIN);
      expect(buildSnippet(REQUESTS.image, 'curl', origin)).not.toContain(origin.split('\n')[0]);
    }
  });

  it('refuses a path that is not one of the media routes', () => {
    const request: SnippetRequest = { method: 'GET', path: "/api/v1/media/x'; id; '" };
    expect(() => buildSnippet(request, 'curl', ORIGIN)).toThrow(/path/);
    expect(() => buildSnippet({ method: 'GET', path: '/etc/passwd' }, 'node', ORIGIN)).toThrow(
      /\/etc\/passwd/,
    );
  });
});

/* ------------------------------------------------------------------ quoting (RX-7) */

const HOSTILE_PROMPTS: ReadonlyArray<readonly [string, string]> = [
  ['an apostrophe', "it's"],
  ['double quotes', 'say "hi"'],
  ['a command substitution', '$(echo pwned)'],
  ['a backtick substitution', '`echo pwned`'],
  ['a variable', '$HOME and ${HOME}'],
  ['a Windows path', 'C:\\temp\\new'],
  ['a newline', 'line one\nline two'],
  ['triple single quotes', "'''"],
  ['triple double quotes', '"""'],
  ['a quote run at the end', 'ends with "" and \\'],
  ['the heredoc delimiter', 'JSON'],
  ['the delimiter on its own line', 'before\nJSON\nafter'],
  ['a raw-string breaker', '"""\nimport os\n"""'],
  ['separator characters', 'tab\there \u2028 \u2029 end'],
];

function requestFor(prompt: string): SnippetRequest {
  return {
    method: 'POST',
    path: PATHS.image,
    body: { prompt, count: 1, watermark: true, tags: [prompt] },
  };
}

function curlBody(snippet: string): string {
  const rows = snippet.split('\n');
  const start = rows.indexOf("  --data-binary @- <<'JSON'");
  expect(start, 'the heredoc opens').toBeGreaterThan(0);
  const end = rows.indexOf('JSON', start + 1);
  expect(end, 'the heredoc closes on its own line').toBeGreaterThan(start);
  expect(rows.slice(start + 1, end).filter((row) => row === 'JSON')).toEqual([]);
  expect(rows.slice(end + 1)).toEqual([]);
  return rows.slice(start + 1, end).join('\n');
}

function pythonBody(snippet: string): string {
  const open = 'json.loads(r"""\n';
  const start = snippet.indexOf(open);
  expect(start, 'the raw string opens').toBeGreaterThan(0);
  const end = snippet.indexOf('\n""")', start);
  expect(end, 'the raw string closes').toBeGreaterThan(start);
  const body = snippet.slice(start + open.length, end);
  // A raw `"""` inside the body would end the string early and Python would see another payload.
  expect(body).not.toContain('"""');
  return body;
}

function nodeBody(snippet: string): unknown {
  const open = 'const payload = ';
  const start = snippet.indexOf(open);
  expect(start, 'the literal opens').toBeGreaterThan(0);
  const end = snippet.indexOf('\n};', start);
  expect(end, 'the literal closes').toBeGreaterThan(start);
  const literal = snippet.slice(start + open.length, end + 2);
  return new Function(`return (${literal});`)() as unknown;
}

describe('quoting round trip (RX-7)', () => {
  for (const [name, prompt] of HOSTILE_PROMPTS) {
    describe(`a prompt with ${name}`, () => {
      const request = requestFor(prompt);

      it('survives the curl heredoc', () => {
        const snippet = buildSnippet(request, 'curl', ORIGIN);
        expect(snippet).not.toMatch(/(^|\s)-d\s/);
        expect(JSON.parse(curlBody(snippet))).toEqual(request.body);
      });

      it('survives the Python raw string', () => {
        const snippet = buildSnippet(request, 'python', ORIGIN);
        expect(JSON.parse(pythonBody(snippet))).toEqual(request.body);
      });

      it('survives the Node object literal', () => {
        const snippet = buildSnippet(request, 'node', ORIGIN);
        expect(nodeBody(snippet)).toEqual(request.body);
      });
    });
  }

  it('wraps the curl delimiter in quotes so the shell expands nothing', () => {
    const snippet = buildSnippet(requestFor('$(rm -rf ~)'), 'curl', ORIGIN);
    expect(snippet).toContain("<<'JSON'");
    expect(snippet).not.toContain('<<JSON');
    expect(snippet).not.toContain('<<"JSON"');
  });
});

/* ------------------------------------------------------------------ running the examples */

const SCRATCH = mkdtempSync(join(tmpdir(), 'snippet-run-'));

afterAll(() => {
  rmSync(SCRATCH, { recursive: true, force: true });
});

function runnable(command: string, args: string[], expected: RegExp): boolean {
  const probe = spawnSync(command, args, { encoding: 'utf8' });
  return probe.status === 0 && expected.test(`${probe.stdout}${probe.stderr}`);
}

const HAS_BASH = runnable('bash', ['-c', 'echo shell-ok'], /shell-ok/);
const PYTHON = ['python3', 'python'].find((name) => runnable(name, ['--version'], /Python 3/));

function runIn(command: string, args: string[], env: Record<string, string> = {}): string {
  const run = spawnSync(command, args, {
    cwd: SCRATCH,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  expect(run.status, `${command} ${args.join(' ')}\n${run.stderr}`).toBe(0);
  return run.stdout;
}

const ENV_KEY = { ARAGON_API_KEY: 'from-the-environment' };

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(join(SCRATCH, name), 'utf8')) as unknown;
}

/** Replaces `requests`: records the call in `sent.json` and answers with the next job state. */
const REQUESTS_STUB = [
  'import json as _json',
  '',
  'class _Reply:',
  '    def __init__(self, data): self._data = data',
  '    def raise_for_status(self): pass',
  '    def json(self): return self._data',
  '',
  'calls = []',
  '',
  'def _record(url, headers, json, timeout):',
  '    calls.append(url)',
  '    with open("sent.json", "w") as out:',
  '        _json.dump({"url": url, "headers": headers, "json": json, "calls": calls}, out)',
  '',
  'def post(url, headers=None, json=None, timeout=None):',
  '    _record(url, headers, json, timeout)',
  '    return _Reply({})',
  '',
  'def get(url, headers=None, timeout=None):',
  '    _record(url, headers, None, timeout)',
  '    status = "running" if len(calls) < 3 else "succeeded"',
  '    return _Reply({"data": {"job": {"status": status, "phase": "generating"}}})',
  '',
].join('\n');

/** Runs the Python poll with `time.sleep` removed, so three polls do not take ten seconds. */
const PYTHON_RUNNER = [
  'import runpy',
  'import sys',
  'import types',
  '',
  'fake_time = types.ModuleType("time")',
  'fake_time.sleep = lambda seconds: None',
  'sys.modules["time"] = fake_time',
  'runpy.run_path("poll.py")',
  '',
].join('\n');

const FETCH_RECORDER = [
  'import { appendFileSync, writeFileSync } from "node:fs";',
  'let calls = 0;',
  'globalThis.setTimeout = (callback) => { callback(); return 0; };',
  'globalThis.fetch = async (url, init) => {',
  '  calls += 1;',
  '  writeFileSync("sent.json", JSON.stringify({ url, init }));',
  '  appendFileSync("urls.txt", url + "\\n");',
  '  const status = calls < 3 ? "running" : "succeeded";',
  '  const job = { status, phase: "generating", asset: null };',
  '  const body = { data: { job } };',
  '  return { ok: true, status: 200, json: async () => body, text: async () => "" };',
  '};',
  '',
].join('\n');

describe('running the examples for real', () => {
  it.skipIf(!HAS_BASH)('feeds a hostile prompt to curl unexpanded', () => {
    for (const [name, prompt] of HOSTILE_PROMPTS) {
      const request = requestFor(prompt);
      // `curl` is replaced by a function that prints what the heredoc delivers on stdin.
      const script = `curl() { cat; }\n${buildSnippet(request, 'curl', ORIGIN)}\n`;
      writeFileSync(join(SCRATCH, 'run.sh'), script, 'utf8');
      expect(JSON.parse(runIn('bash', ['run.sh'])), name).toEqual(request.body);
    }
  });

  it.skipIf(!HAS_BASH)('expands only the job id in the curl poll', () => {
    const script = `curl() { printf '%s\\n' "$@"; }\n${buildVideoPollSnippet('curl', ORIGIN)}\n`;
    writeFileSync(join(SCRATCH, 'poll.sh'), script, 'utf8');
    const args = runIn('bash', ['poll.sh'], ENV_KEY).split('\n');
    expect(args).toContain(`${ORIGIN}/api/v1/media/jobs/<data.job.id from the submit response>`);
    expect(args).toContain('Authorization: Bearer from-the-environment');
  });

  it.skipIf(PYTHON === undefined)('hands a hostile prompt to requests intact', () => {
    writeFileSync(join(SCRATCH, 'requests.py'), REQUESTS_STUB, 'utf8');
    for (const [name, prompt] of HOSTILE_PROMPTS) {
      const request = requestFor(prompt);
      writeFileSync(join(SCRATCH, 'example.py'), buildSnippet(request, 'python', ORIGIN), 'utf8');
      runIn(PYTHON ?? 'python', ['example.py'], ENV_KEY);
      const sent = readJson('sent.json') as {
        url: string;
        headers: Record<string, string>;
        json: unknown;
      };
      expect(sent.json, name).toEqual(request.body);
      expect(sent.url).toBe(`${ORIGIN}${PATHS.image}`);
      expect(sent.headers.Authorization).toBe('Bearer from-the-environment');
    }
  });

  it.skipIf(PYTHON === undefined)('polls a job from Python until it ends', () => {
    writeFileSync(join(SCRATCH, 'requests.py'), REQUESTS_STUB, 'utf8');
    writeFileSync(join(SCRATCH, 'poll.py'), buildVideoPollSnippet('python', ORIGIN), 'utf8');
    writeFileSync(join(SCRATCH, 'run_poll.py'), PYTHON_RUNNER, 'utf8');
    const printed = runIn(PYTHON ?? 'python', ['run_poll.py'], ENV_KEY).trim().split(/\r?\n/);
    expect(printed).toEqual(['running generating', 'running generating', 'succeeded generating']);
    const sent = readJson('sent.json') as { calls: string[] };
    expect(sent.calls).toHaveLength(3);
    expect(sent.calls[0]).toBe(
      `${ORIGIN}/api/v1/media/jobs/<data.job.id from the submit response>`,
    );
  });

  it('hands a hostile prompt to fetch intact', () => {
    for (const [name, prompt] of HOSTILE_PROMPTS) {
      const request = requestFor(prompt);
      const script = `${FETCH_RECORDER}${buildSnippet(request, 'node', ORIGIN)}\n`;
      writeFileSync(join(SCRATCH, 'example.mjs'), script, 'utf8');
      runIn(process.execPath, ['example.mjs'], ENV_KEY);
      const sent = readJson('sent.json') as {
        url: string;
        init: { method: string; headers: Record<string, string>; body: string };
      };
      expect(JSON.parse(sent.init.body), name).toEqual(request.body);
      expect(sent.init.method).toBe('POST');
      expect(sent.url).toBe(`${ORIGIN}${PATHS.image}`);
      expect(sent.init.headers.Authorization).toBe('Bearer from-the-environment');
    }
  });

  it('polls a job from Node until it ends', () => {
    rmSync(join(SCRATCH, 'urls.txt'), { force: true });
    const script = `${FETCH_RECORDER}${buildVideoPollSnippet('node', ORIGIN)}\n`;
    writeFileSync(join(SCRATCH, 'poll.mjs'), script, 'utf8');
    const printed = runIn(process.execPath, ['poll.mjs'], ENV_KEY).trim().split(/\r?\n/);
    expect(printed).toEqual(['running generating', 'running generating', 'succeeded generating']);
    const urls = readFileSync(join(SCRATCH, 'urls.txt'), 'utf8').trim().split('\n');
    const encodedId = encodeURIComponent('<data.job.id from the submit response>');
    expect(urls).toEqual(Array(3).fill(`${ORIGIN}/api/v1/media/jobs/${encodedId}`));
  });
});
