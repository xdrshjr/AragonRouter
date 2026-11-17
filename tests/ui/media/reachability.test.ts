/**
 * AC-26 / L-14 for the Studio: nothing is written and left unreachable. Every client-side media
 * route is called by a function of `api/media.ts`, and every one of those functions is used by a
 * component, so "written but never mounted" and "endpoint the console cannot reach" are red
 * tests instead of review findings.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url));

function walk(relativeDir: string, pattern: RegExp): string[] {
  const root = join(SRC, relativeDir);
  const found: string[] = [];
  for (const entry of readdirSync(root)) {
    const relative = `${relativeDir}/${entry}`;
    if (statSync(join(SRC, relative)).isDirectory()) found.push(...walk(relative, pattern));
    else if (pattern.test(entry)) found.push(relative);
  }
  return found;
}

function read(relative: string): string {
  return readFileSync(join(SRC, relative), 'utf8');
}

const CLIENT = read('components/console/api/media.ts');

/** The path a route file serves, in the form the client writes it. */
function clientPathOf(routeFile: string, base: string): string {
  const path = routeFile
    .replace(/^app\/api\/(v1|me)/, '')
    .replace(/\/route\.ts$/, '')
    .replace(/\[id\]/g, '${encodeURIComponent(id)}');
  return base === 'me' ? path.replace(/^\/media/, '/media') : path;
}

const MEDIA_ROUTES = [
  ...walk('app/api/v1', /^route\.ts$/).filter(
    (file) => file.startsWith('app/api/v1/media/') || file === 'app/api/v1/capabilities/route.ts',
  ),
  ...walk('app/api/me/media', /^route\.ts$/),
];

describe('every client-side media route is called by a client function', () => {
  it('finds the routes it expects', () => {
    expect(MEDIA_ROUTES.length).toBeGreaterThanOrEqual(12);
  });

  for (const route of MEDIA_ROUTES) {
    const isMember = route.startsWith('app/api/me/');
    it(`reaches ${route}`, () => {
      const path = clientPathOf(route, isMember ? 'me' : 'v1');
      if (/\/media\/search\/(images|videos|sounds)$/.test(path)) {
        // The three search routes share one function: the kind is the last path segment.
        expect(CLIENT).toContain('/media/search/${kind}');
        expect(CLIENT).toContain("kind: SearchKind");
        return;
      }
      if (path.endsWith('/jobs/${encodeURIComponent(id)}/cancel')) {
        expect(CLIENT).toContain('`/media/jobs/${encodeURIComponent(id)}/cancel`');
        return;
      }
      expect(CLIENT, path).toContain(path.replace(/^\/media\/(assets|jobs)$/, '/media/$1'));
    });
  }

  it('reads a single job and deletes a single asset by the same id route', () => {
    expect(CLIENT).toContain('`/media/jobs/${encodeURIComponent(id)}`');
    expect(CLIENT).toContain('`/media/assets/${encodeURIComponent(id)}`');
  });
});

describe('every client function is used by a component', () => {
  const exported = [...CLIENT.matchAll(/^export async function (\w+)/gm)].map((match) => match[1] ?? '');
  const consumers = walk('components', /\.tsx?$/)
    .filter((file) => !file.startsWith('components/console/api/'))
    .map((file) => ({ file, source: read(file) }));

  it('exports the eleven functions of the Studio client', () => {
    expect(exported.sort()).toEqual([
      'cancelMediaJob',
      'deleteMyMediaAsset',
      'generateMediaImages',
      'getMediaJob',
      'ingestMediaAsset',
      'listMediaCapabilities',
      'listMyMediaAssets',
      'listMyMediaJobs',
      'searchMedia',
      'submitMediaVideo',
      'synthesizeMediaSpeech',
    ]);
  });

  for (const name of exported) {
    it(`mounts ${name}`, () => {
      const users = consumers.filter(({ source }) => new RegExp(`\\b${name}\\b`).test(source));
      expect(users.map((entry) => entry.file), name).not.toEqual([]);
      // A mention in a comment would not do: some file must import it.
      expect(
        users.some(({ source }) => new RegExp(`import[^;]*\\b${name}\\b[^;]*from '@/components/console/api'`).test(source)),
        name,
      ).toBe(true);
    });
  }

  it('is re-exported by the barrel under the same names', () => {
    const barrel = read('components/console/api/index.ts');
    for (const name of exported) expect(barrel, name).toContain(name);
  });
});

describe('the page is mounted', () => {
  it('has a page that mounts the Studio and titles itself with the Studio key', () => {
    const page = read('app/console/media/page.tsx');
    expect(page).toContain("import { MediaStudio } from '@/components/console/media/MediaStudio'");
    expect(page).toContain('<MediaStudio />');
    expect(page).toContain("t('media.page.title')");
  });

  it('mounts every tab and every list the Studio ships', () => {
    const studio = read('components/console/media/MediaStudio.tsx');
    for (const tab of ['ImageTab', 'VideoTab', 'VoiceTab', 'SearchTab', 'LibraryTab']) {
      expect(studio, tab).toContain(`<${tab}`);
    }
    const library = read('components/console/media/LibraryTab.tsx');
    expect(library).toContain('<AssetsSection');
    expect(library).toContain('<JobsSection');
    expect(library).toContain('<JobCard');
    expect(library).toContain('<AssetCard');
  });
});
