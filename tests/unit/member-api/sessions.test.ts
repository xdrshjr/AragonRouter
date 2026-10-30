import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as sessionsRoute from '@/app/api/me/sessions/route';
import * as sessionRoute from '@/app/api/me/sessions/[id]/route';
import { closeDb } from '@/lib/db';
import { SESSION_COOKIE, createSession, getSessionById } from '@/lib/sessions';
import type { UserPublic, UserSessionPublic } from '@/lib/types';
import {
  createMemberUser,
  jsonRequest,
  prepareTestEnv,
  readJson,
  routeContext,
} from '../test-helpers';

/**
 * C-ME-API `GET /api/me/sessions` + `DELETE /api/me/sessions/[id]`.
 *
 * The device list and device sign-out are the two places where a self-service endpoint
 * could expose another account, so every case here drives the real handlers with real
 * session rows: own devices only, exactly one `current`, foreign ids answered like
 * unknown ids, and a repeat delete that stays 200.
 */

const BASE = 'http://localhost';

interface Device {
  id: string;
  headers: Record<string, string>;
}

/** Mint a live session for a user and the cookie header that carries it. */
function deviceFor(user: UserPublic, userAgent: string): Device {
  const session = createSession(user.id, { userAgent });
  return { id: session.sessionId, headers: { cookie: `${SESSION_COOKIE}=${session.token}` } };
}

async function listSessions(headers: Record<string, string>): Promise<Response> {
  return sessionsRoute.GET(jsonRequest(`${BASE}/api/me/sessions`, { method: 'GET', headers }));
}

async function deleteSession(
  id: string,
  headers: Record<string, string>,
): Promise<Response> {
  return sessionRoute.DELETE(
    jsonRequest(`${BASE}/api/me/sessions/${id}`, { method: 'DELETE', headers }),
    routeContext({ id }),
  );
}

describe('C-ME-API sessions', () => {
  beforeEach(() => {
    prepareTestEnv();
  });

  afterEach(() => {
    closeDb();
  });

  it('answers a guest with the shared 401 envelope on both endpoints', async () => {
    const list = await listSessions({});
    expect(list.status).toBe(401);
    expect(await readJson<{ error: { message: string } }>(list)).toEqual({
      error: { message: 'unauthorized' },
    });

    const removed = await deleteSession('0123456789abcdef0123456789abcdef', {});
    expect(removed.status).toBe(401);
    expect(await readJson<{ error: { message: string } }>(removed)).toEqual({
      error: { message: 'unauthorized' },
    });
  });

  it('lists only the caller devices and marks exactly the calling session as current', async () => {
    const alice = createMemberUser('sessions-alice');
    const bob = createMemberUser('sessions-bob');
    const aliceLaptop = deviceFor(alice, 'alice-laptop');
    const alicePhone = deviceFor(alice, 'alice-phone');
    const bobDevice = deviceFor(bob, 'bob-laptop');

    const response = await listSessions(aliceLaptop.headers);
    expect(response.status).toBe(200);
    const { data } = await readJson<{ data: UserSessionPublic[] }>(response);

    expect(data.map((entry) => entry.id).sort()).toEqual([aliceLaptop.id, alicePhone.id].sort());
    const current = data.filter((entry) => entry.current);
    expect(current).toHaveLength(1);
    expect(current[0]?.id).toBe(aliceLaptop.id);
    expect(data.find((entry) => entry.id === alicePhone.id)?.current).toBe(false);
    // Another account's device is neither listed nor hinted at.
    expect(data.map((entry) => entry.id)).not.toContain(bobDevice.id);
    expect(JSON.stringify(data)).not.toContain('bob-laptop');

    // The same call from the other device flips the marker, not the membership.
    const fromPhone = await readJson<{ data: UserSessionPublic[] }>(
      await listSessions(alicePhone.headers),
    );
    expect(fromPhone.data.filter((entry) => entry.current).map((entry) => entry.id)).toEqual([
      alicePhone.id,
    ]);
  });

  it('signs one own device out and keeps the operation idempotent', async () => {
    const alice = createMemberUser('sessions-alice-2');
    const laptop = deviceFor(alice, 'alice-laptop');
    const phone = deviceFor(alice, 'alice-phone');

    const first = await deleteSession(phone.id, laptop.headers);
    expect(first.status).toBe(200);
    expect(await readJson<{ data: { ok: true } }>(first)).toEqual({ data: { ok: true } });
    expect(getSessionById(phone.id)?.revoked_at).not.toBeNull();

    // The revoked device can no longer authenticate.
    expect((await listSessions(phone.headers)).status).toBe(401);

    // Repeating the delete stays 200 and does not clear the original timestamp.
    const revokedAt = getSessionById(phone.id)?.revoked_at;
    const again = await deleteSession(phone.id, laptop.headers);
    expect(again.status).toBe(200);
    expect(getSessionById(phone.id)?.revoked_at).toBe(revokedAt);

    // The surviving device is still listed on its own.
    const remaining = await readJson<{ data: UserSessionPublic[] }>(
      await listSessions(laptop.headers),
    );
    expect(remaining.data.map((entry) => entry.id)).toEqual([laptop.id]);
  });

  it('answers a foreign session id exactly like an unknown one and revokes nothing', async () => {
    const alice = createMemberUser('sessions-alice-3');
    const bob = createMemberUser('sessions-bob-3');
    const aliceDevice = deviceFor(alice, 'alice-laptop');
    const bobDevice = deviceFor(bob, 'bob-laptop');

    const foreign = await deleteSession(bobDevice.id, aliceDevice.headers);
    expect(foreign.status).toBe(404);
    expect(await readJson<{ error: { message: string } }>(foreign)).toEqual({
      error: { message: 'session not found' },
    });

    const unknown = await deleteSession('ffffffffffffffffffffffffffffffff', aliceDevice.headers);
    expect(unknown.status).toBe(404);
    expect(await readJson<{ error: { message: string } }>(unknown)).toEqual({
      error: { message: 'session not found' },
    });

    // Neither answer revealed which case it was, and Bob is still signed in.
    expect(getSessionById(bobDevice.id)?.revoked_at).toBeNull();
    expect((await listSessions(bobDevice.headers)).status).toBe(200);
  });

  it('lets a caller sign its own current session out', async () => {
    const alice = createMemberUser('sessions-alice-4');
    const device = deviceFor(alice, 'alice-laptop');

    const response = await deleteSession(device.id, device.headers);
    expect(response.status).toBe(200);
    // The cookie that made this request no longer authenticates.
    expect((await listSessions(device.headers)).status).toBe(401);
    // A repeat call from a dead session is a 401, not a second 200: the actor is gone.
    expect((await deleteSession(device.id, device.headers)).status).toBe(401);
  });
});
