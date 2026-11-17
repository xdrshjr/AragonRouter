/** Types of `media-stub-upstream.mjs`, so the TypeScript suites can use it without `any`. */

import type { IncomingMessage } from 'node:http';

export type StubAuthKind = 'bearer' | 'client-id' | 'token' | 'x-api-key' | 'bare' | 'none';

/** The route keys of the stub's table. */
export type StubRoute =
  | 'cdn'
  | 'ark-images'
  | 'ark-video-create'
  | 'ark-video-poll'
  | 'ark-video-list'
  | 'tts'
  | 'unsplash'
  | 'download-location'
  | 'pexels'
  | 'freesound'
  | 'unknown';

/** One request the stub received. */
export interface StubRequestRecord {
  method: string;
  path: string;
  route: StubRoute;
  authKind: StubAuthKind;
  /** The credential value as sent; tests compare it with `STUB_KEYS`. */
  credential: string;
  hasAuthorization: boolean;
  /** `X-Api-Resource-Id` of a TTS call. */
  resourceId: string | null;
  host: string;
  /** Parsed JSON body of the POST routes. */
  body?: Record<string, unknown>;
}

export interface MediaStubOptions {
  failImageCalls?: number[];
  videoPollsUntilDone?: number;
  ttsFailAfterFirstFrame?: boolean;
  enforceAuth?: boolean;
  echoCredentials?: boolean;
}

export interface StubFaultSpec {
  status?: number;
  body?: unknown | ((request: IncomingMessage) => unknown);
  headers?: Record<string, string>;
  delayMs?: number;
  hang?: 'before-headers' | 'after-headers';
  /** How many requests the fault applies to; default: every one until cleared. */
  times?: number;
}

export interface StubHold {
  /** Settles when the first request of the held route is parked. */
  arrived: Promise<void>;
  release: () => void;
}

export interface MediaStubState {
  requests: StubRequestRecord[];
  imageCalls: number;
  /** Poll count by upstream task id. */
  videoPolls: Map<string, number>;
  behavior: {
    failImageCalls: Set<number>;
    videoPollsUntilDone: number;
    ttsBreakAfterFirstFrame: boolean;
    enforceAuth: boolean;
    echoCredentials: boolean;
  };
}

export interface MediaStub {
  port: number;
  baseUrl: string;
  state: MediaStubState;
  requestsWithAuth: (kind: StubAuthKind) => StubRequestRecord[];
  requestsTo: (route: StubRoute) => StubRequestRecord[];
  fault: (route: StubRoute, spec: StubFaultSpec) => void;
  clearFaults: () => void;
  hold: (route: StubRoute) => StubHold;
  reset: () => void;
  stop: () => Promise<void>;
}

export interface Canary {
  port: number;
  origin: string;
  state: {
    connections: number;
    requests: Array<{
      method: string | undefined;
      path: string;
      authorization: string | null;
      apiKey: string | string[] | null;
    }>;
  };
  stop: () => Promise<void>;
}

export const STUB_KEYS: Readonly<{
  ark: string;
  tts: string;
  unsplash: string;
  pexels: string;
  freesound: string;
}>;

export const FIXTURES: Readonly<{ png: Buffer; mp4: Buffer; mp3: Buffer }>;
export const TTS_FIRST_FRAME_BYTES: number;
export const SEARCH_PAGES: number;

export function startMediaStub(options?: MediaStubOptions): Promise<MediaStub>;
export function startCanary(): Promise<Canary>;
