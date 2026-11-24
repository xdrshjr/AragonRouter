import { describe, expect, it } from 'vitest';
import * as guideRoute from '@/app/api/v1/capabilities/[id]/guide/route';
import * as clientCapabilitiesRoute from '@/app/api/v1/capabilities/route';
import * as assetRoute from '@/app/api/v1/media/assets/[id]/route';
import * as imagesRoute from '@/app/api/v1/media/images/generations/route';
import * as cancelRoute from '@/app/api/v1/media/jobs/[id]/cancel/route';
import * as messagesRoute from '@/app/api/v1/messages/route';
import * as meKeysRoute from '@/app/api/me/keys/route';
import { findActiveApiKeyRecord } from '@/lib/apikeys';
import { mintCapabilityPass } from '@/lib/media/pass';
import type { AssetDto } from '@/lib/media/view-types';
import type { CapabilityId } from '@/lib/media/types';
import {
  createMember,
  expectNoSecretLeaks,
  provisionUpstream,
  send,
  useMediaWorld,
  type Actor,
  type Member,
} from './media-harness';
import { FIXTURES } from './media-stub-upstream.mjs';
import { classifyMediaFailure } from '@/lib/agent/capability/failure';
import { parseConversation } from '@/lib/agent/digest/messages';
import type { NeutralConversation } from '@/lib/agent/types';

/**
 * AC-CA-7 / AC-CA-8 through the real route handlers: a capability pass does what a card tells
 * an Agent to do (generate, read the result, read the guide) and nothing else.
 */

const world = useMediaWorld({ stub: { echoCredentials: true } });

function passActor(member: Member, capabilities: CapabilityId[] = ['ai_image']): { actor: Actor; pass: string } {
  const record = findActiveApiKeyRecord(member.keyValue);
  if (!record) throw new Error('the member key is not active');
  const pass = mintCapabilityPass({ keyId: record.id, capabilities, ttlSec: 1200, now: Date.now() });
  return { actor: { headers: { authorization: `Bearer ${pass}` } }, pass };
}

async function generate(as: Actor) {
  return send(imagesRoute.POST, 'POST', '/api/v1/media/images/generations', {
    as,
    body: { prompt: 'a cat', count: 1 },
  });
}

describe('a capability pass against the real media routes', () => {
  it('generates an image and reads it back, with no API key in sight (AC-CA-8)', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const { actor, pass } = passActor(maria);

    const created = await generate(actor);
    expect(created.status, created.text).toBe(200);
    const asset = created.data<{ assets: AssetDto[] }>().assets[0] as AssetDto;

    const bytes = await send(assetRoute.GET, 'GET', asset.url, { as: actor, params: { id: asset.id } });
    expect(bytes.status).toBe(200);
    expect(bytes.bytes.equals(FIXTURES.png)).toBe(true);

    const list = await send(clientCapabilitiesRoute.GET, 'GET', '/api/v1/capabilities', { as: actor });
    expect(list.status).toBe(200);
    expectNoSecretLeaks([pass]);
  });

  it('refuses a capability the pass does not name, with the stable code and a telling message', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const { actor } = passActor(maria, ['tts']);
    const refused = await generate(actor);
    expect(refused.status).toBe(403);
    expect(refused.errorCode()).toBe('capability_disabled');
    expect(refused.text).toContain('this pass does not include ai_image');
  });

  it('cannot delete an asset, cancel a job, or reach the LLM relay (CA-INV-8)', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const { actor } = passActor(maria);
    const asset = (await generate(actor)).data<{ assets: AssetDto[] }>().assets[0] as AssetDto;

    const del = await send(assetRoute.DELETE, 'DELETE', asset.url, { as: actor, params: { id: asset.id } });
    expect(del.status).toBe(401);
    const cancel = await send(cancelRoute.POST, 'POST', '/api/v1/media/jobs/x/cancel', { as: actor, params: { id: 'x' } });
    expect(cancel.status).toBe(401);
    const relay = await send(messagesRoute.POST, 'POST', '/api/v1/messages', {
      as: actor,
      body: { model: 'm', max_tokens: 8, messages: [{ role: 'user', content: 'hi' }] },
    });
    expect(relay.status).toBe(401);
    const stillThere = await send(assetRoute.GET, 'GET', asset.url, { as: maria.apiKey, params: { id: asset.id } });
    expect(stillThere.status).toBe(200);
  });

  it('does not see what the same member made with another key or in the console', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const viaKey = (await generate(maria.apiKey)).data<{ assets: AssetDto[] }>().assets[0] as AssetDto;
    const other = await send(meKeysRoute.POST, 'POST', '/api/me/keys', { as: maria.session, body: { name: 'second' } });
    expect(other.status).toBe(201);
    const { actor } = passActor(maria);
    // The first key produced it; a pass minted for the *first* key reads it, a pass for the second does not.
    expect((await send(assetRoute.GET, 'GET', viaKey.url, { as: actor, params: { id: viaKey.id } })).status).toBe(200);
    const secondKey = other.data<{ key: string }>().key;
    const second = passActor({ ...maria, keyValue: secondKey });
    expect((await send(assetRoute.GET, 'GET', viaKey.url, { as: second.actor, params: { id: viaKey.id } })).status).toBe(404);
  });

  it('keeps an administrator-key pass out of other accounts (RV-1, blocking condition 1)', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const theirs = (await generate(maria.apiKey)).data<{ assets: AssetDto[] }>().assets[0] as AssetDto;

    const adminKeyReply = await send(meKeysRoute.POST, 'POST', '/api/me/keys', { as: world.admin, body: { name: 'admin-key' } });
    expect(adminKeyReply.status).toBe(201);
    const adminKey = adminKeyReply.data<{ key: string }>().key;
    const adminMember: Member = { ...maria, keyValue: adminKey };
    const { actor } = passActor(adminMember);

    // Directly with the key an administrator may read any account's asset; through a pass it may not.
    const direct = await send(assetRoute.GET, 'GET', theirs.url, { as: { headers: { 'x-api-key': adminKey } }, params: { id: theirs.id } });
    expect(direct.status).toBe(200);
    const viaPass = await send(assetRoute.GET, 'GET', theirs.url, { as: actor, params: { id: theirs.id } });
    expect(viaPass.status).toBe(404);

    const own = (await generate(actor)).data<{ assets: AssetDto[] }>().assets[0] as AssetDto;
    expect((await send(assetRoute.GET, 'GET', own.url, { as: actor, params: { id: own.id } })).status).toBe(200);
  });

  it('serves the guide to a pass, as Markdown, within 6 KB, with the member own quota (AC-CA-9)', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const { actor } = passActor(maria);
    const guide = await send(guideRoute.GET, 'GET', '/api/v1/capabilities/ai_image/guide', { as: actor, params: { id: 'ai_image' } });
    expect(guide.status).toBe(200);
    expect(guide.headers.get('content-type')).toContain('text/markdown');
    expect(guide.headers.get('cache-control')).toBe('no-store');
    expect(guide.bytes.length).toBeLessThanOrEqual(6144);
    expect(guide.text).toContain('available');
    expect(guide.text).toContain('Authorization: Bearer');
    expect(guide.text).not.toMatch(/baseUrl|provider|stub|keyHint/i);

    const down = await send(guideRoute.GET, 'GET', '/api/v1/capabilities/tts/guide', { as: actor, params: { id: 'tts' } });
    expect(down.status).toBe(200);
    expect(down.text).toContain('unavailable (');
    expect((await send(guideRoute.GET, 'GET', '/api/v1/capabilities/web_search/guide', { as: actor, params: { id: 'web_search' } })).status).toBe(404);
    expect((await send(guideRoute.GET, 'GET', '/api/v1/capabilities/ai_image/guide?lang=fr', { as: actor, params: { id: 'ai_image' } })).status).toBe(400);
    const zh = await send(guideRoute.GET, 'GET', '/api/v1/capabilities/ai_image/guide?lang=zh-CN', { as: actor, params: { id: 'ai_image' } });
    expect(zh.text).toContain('状态');
  });

  it('serves the PowerShell form on request and refuses an unknown shell (spec CG 4.7)', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const { actor } = passActor(maria);

    const win = await send(guideRoute.GET, 'GET', '/api/v1/capabilities/ai_image/guide?shell=powershell', { as: actor, params: { id: 'ai_image' } });
    expect(win.status).toBe(200);
    // A bare PowerShell resolves `curl` to Invoke-WebRequest, and a GBK console mangles the body.
    expect(win.text).toContain('curl.exe');
    expect(win.text).toContain("--data-binary '@body.json'");
    expect(win.text).not.toContain("-d '");
    expect(win.bytes.length).toBeLessThanOrEqual(6144);

    const posix = await send(guideRoute.GET, 'GET', '/api/v1/capabilities/ai_image/guide?shell=posix', { as: actor, params: { id: 'ai_image' } });
    expect(posix.status).toBe(200);
    expect(posix.text).toContain("-d '");

    const bad = await send(guideRoute.GET, 'GET', '/api/v1/capabilities/ai_image/guide?shell=cmd', { as: actor, params: { id: 'ai_image' } });
    expect(bad.status).toBe(400);
    expect(bad.text).toContain('shell must be posix or powershell');
  });
});

/**
 * The closure reads what the media plane really sends (spec CG 4.4, AC-CG-07): the classifier is
 * fed the exact bytes of a live error response, through the same digest parser a real request
 * uses, so the action it picks cannot drift from the API the Agent is talking to.
 */
function convFromToolResult(body: string): NeutralConversation {
  const parsed = parseConversation('anthropic', {
    messages: [
      { role: 'user', content: '画一张猫的海报' },
      {
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'call-1',
            name: 'Bash',
            input: { command: 'curl -X POST https://gw.test/api/v1/media/images/generations' },
          },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: body }] },
    ],
  });
  if (!parsed) throw new Error('the fixture does not parse');
  return parsed;
}

describe('the failure closure against the real media routes (AC-CG-07)', () => {
  it('reads a live 403 as the terminal action it is', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const { actor } = passActor(maria, ['tts']);
    const refused = await generate(actor);
    expect(refused.status).toBe(403);

    const failure = classifyMediaFailure(convFromToolResult(refused.text));
    expect(failure?.code).toBe('capability_disabled');
    expect(failure?.action).toBe('terminal');
    // The body names no endpoint, so the ledger supplies the capability (spec CG 4.5).
    expect(failure?.id).toBeNull();
  });

  it('reads a live 400 as the parameter-level action it is', async () => {
    await provisionUpstream(world, 'image');
    const maria = await createMember('maria');
    const rejected = await send(imagesRoute.POST, 'POST', '/api/v1/media/images/generations', {
      as: maria.apiKey,
      body: { count: 1 },
    });
    expect(rejected.status).toBe(400);

    const failure = classifyMediaFailure(convFromToolResult(rejected.text));
    expect(failure?.code).toBe('invalid_request');
    expect(failure?.action).toBe('escalate');
  });

  it('answers a real connect failure with retryable:true and a retry hint, not a wait (spec CG 4.7)', async () => {
    // The reported failure reproduced at the only layer a test can own: the upstream is unreachable,
    // so the classifier says `not_sent`, the envelope must say `retryable: true`, and the Agent must
    // be told to retry instead of being told there is nothing to do.
    // A closed high port, not port 1: undici refuses the RFC 1700 "bad ports" locally with
    // `bad port` and no syscall, which is correctly read as "may have been sent". A refused TCP
    // connect is the case that proves `not_sent`.
    await provisionUpstream(world, 'image', { baseUrl: 'http://127.0.0.1:45999/v1' });
    const maria = await createMember('maria');
    const refused = await generate(maria.apiKey);
    expect(refused.status, refused.text).toBe(502);

    const body = JSON.parse(refused.text) as { error: { code: string; retryable?: boolean } };
    expect(body.error.code).toBe('upstream_unavailable');
    expect(body.error.retryable).toBe(true);

    const failure = classifyMediaFailure(convFromToolResult(refused.text));
    expect(failure?.action).toBe('retry');
    expect(failure?.retryable).toBe(true);
  });
});
