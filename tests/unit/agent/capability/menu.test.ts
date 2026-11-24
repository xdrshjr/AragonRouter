import { beforeEach, describe, expect, it } from 'vitest';
import { resetAvailabilityCacheForTests } from '@/lib/agent/capability/availability';
import { CAPABILITY_HINTS } from '@/lib/agent/capability/catalog';
import { menuBlock, menuTextOf } from '@/lib/agent/capability/card';
import {
  describeMenuDecision,
  planCapabilityMenu,
  type MenuInput,
} from '@/lib/agent/capability/menu';
import { planCapabilityHints, type PlanHintsInput } from '@/lib/agent/capability/plan';
import { capabilityStates, resetCapabilityStatesForTests } from '@/lib/agent/capability/state';
import { resetUnclassifiedToolsForTests } from '@/lib/agent/capability/executors';
import type { CapabilityPlan } from '@/lib/agent/capability/types';
import { loadAgentConfig } from '@/lib/agent/config';
import { parseConversation } from '@/lib/agent/digest/messages';
import { composeInjection } from '@/lib/agent/inject/compose';
import { CAPABILITY_CARD_VERSION, CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { resetPolicyFastCacheForTests, resolveAgentPlan } from '@/lib/agent/policy';
import { resetPolicyCachesForTests } from '@/lib/agent/policy-repo';
import { resetPrefsCacheForTests } from '@/lib/agent/prefs';
import { skipCounters, resetSkipCountersForTests } from '@/lib/agent/counters';
import type { AgentPlan, NeutralConversation } from '@/lib/agent/types';
import { CAPABILITY_IDS, type CapabilityId } from '@/lib/media/types';
import { enableCapability, setupReadyMedia } from './helpers';

const MODEL = 'claude-test';
const CONV_KEY = 'conv-menu';
const TASK = 'Build a landing page for a coffee shop called Bean There';
const SHORT_CJK = '画只猫';

/** The sub-pools a request would carry; only `capabilityUnits` matters to the menu (spec CG 4.3). */
const LIMITS = {
  totalUnits: 3200,
  reviewMaxChars: 600,
  memoryUnits: 1200,
  geneUnits: 1600,
  bodyTopK: 2,
  guidanceUnits: 800,
  capabilityUnits: 2000,
};

let userId = '';

function httpRequest(headers: Record<string, string> = { host: 'gw.test', 'x-forwarded-proto': 'https' }): Request {
  return new Request('http://internal/api/v1/messages', { headers });
}

function planOf(): AgentPlan {
  const planned = resolveAgentPlan({ keyId: 'key-1', ownerUserId: userId, modelKey: MODEL, headerOff: false });
  if (!planned.ok) throw new Error(`no plan: ${planned.reason}`);
  return planned.plan;
}

type RawMessage = Record<string, unknown>;

function userText(text: string): RawMessage {
  return { role: 'user', content: text };
}

function convOf(messages: RawMessage[], tools: string[] = ['Bash']): NeutralConversation {
  const body: Record<string, unknown> = { messages };
  if (tools.length > 0) body.tools = tools.map((name) => ({ name }));
  const conv = parseConversation('anthropic', body);
  if (!conv) throw new Error('unparseable');
  return conv;
}

function menuInput(overrides: Partial<MenuInput> & { conv: NeutralConversation }): MenuInput {
  return {
    plan: planOf(),
    config: loadAgentConfig(),
    request: httpRequest(),
    convKey: CONV_KEY,
    triage: null,
    ...overrides,
  };
}

function hints(overrides: Partial<PlanHintsInput> & { conv: NeutralConversation }) {
  return planCapabilityHints({
    plan: planOf(),
    config: loadAgentConfig(),
    request: httpRequest(),
    convKey: CONV_KEY,
    needs: null,
    ...overrides,
  });
}

function counted(reason: string): number {
  return skipCounters().snapshot().find((row) => row.reason === reason)?.count ?? 0;
}

/** Enable the capability layer with the round-3 menu on (the shared helper leaves it off). */
function enableMenu(patch: Record<string, unknown> = {}): void {
  enableCapability({ menu: { enabled: true, maxIds: 3 }, ...patch });
}

beforeEach(() => {
  ({ userId } = setupReadyMedia());
  resetPolicyCachesForTests();
  resetPrefsCacheForTests();
  resetPolicyFastCacheForTests();
  resetCapabilityStatesForTests();
  resetAvailabilityCacheForTests();
  resetUnclassifiedToolsForTests();
  resetSkipCountersForTests();
  enableMenu();
});

describe('the arrival menu (AC-CG-01, AC-CG-02, AC-CG-03, AC-CG-05)', () => {
  it('appears for a new task when nothing else speaks, without a pass', () => {
    const outcome = hints({ conv: convOf([userText(TASK)]) });
    expect(outcome.plan?.mode).toBe('menu');
    expect(outcome.plan?.ids.length).toBeGreaterThan(0);
    expect(outcome.plan?.sources.every((source) => source === 'menu')).toBe(true);
    expect(outcome.plan?.head).toContain('AragonRouter can also do these over HTTP for this task');
    expect(outcome.plan?.head).toContain('POST /api/v1/media/images/generations');
    expect(outcome.plan?.head).not.toContain('arp1.');
    expect(outcome.plan?.head.length).toBeLessThanOrEqual(CAPABILITY_LIMITS.menuMaxChars);
  });

  it('gives way to the lexicon card, never to two blocks in one request (CG-INV-2)', () => {
    const outcome = hints({ conv: convOf([userText('画一张猫的海报')]) });
    expect(outcome.plan?.mode).toBe('card');
  });

  it('is sent only once per task hash (AC-CG-02)', () => {
    const conv = convOf([userText(TASK)]);
    expect(hints({ conv }).plan?.mode).toBe('menu');
    expect(hints({ conv }).plan).toBeNull();
    expect(counted('capability_menu_dedup')).toBe(1);
  });

  it('treats a three-character CJK task as an arrival (CG-5)', () => {
    expect(hints({ conv: convOf([userText(SHORT_CJK)]) }).plan?.mode).toBe('menu');
  });

  it('says nothing for a request that is not an arrival', () => {
    expect(hints({ conv: convOf([userText('ok')]) }).plan).toBeNull();
    expect(describeMenuDecision(menuInput({ conv: convOf([userText('/help')]) }))).toEqual({
      wouldShow: false,
      reason: 'capability_menu_no_arrival',
      ids: [],
    });
  });

  it('says nothing to a client without a shell or script tool (AC-CG-05)', () => {
    expect(hints({ conv: convOf([userText(TASK)], ['WebFetch']) }).plan).toBeNull();
    expect(counted('capability_no_executor')).toBe(1);
  });

  it('sends nothing when every usable capability is excluded, and counts it', () => {
    enableMenu({ exclude: [...CAPABILITY_IDS] });
    expect(hints({ conv: convOf([userText(TASK)]) }).plan).toBeNull();
    expect(counted('capability_menu_empty')).toBe(1);
  });

  it('is off with the switch, and the switch is the first gate', () => {
    enableCapability({ menu: { enabled: false } });
    expect(hints({ conv: convOf([userText(TASK)]) }).plan).toBeNull();
    expect(counted('capability_menu_off')).toBe(1);
  });

  it('needs an origin, exactly like the cards', () => {
    const request = httpRequest({});
    expect(planCapabilityMenu(menuInput({ conv: convOf([userText(TASK)]), request }))).toBeNull();
    expect(counted('capability_no_origin')).toBe(1);
  });

  it('never remembers in a preview, so the preview keeps showing it', () => {
    const conv = convOf([userText(TASK)]);
    expect(planCapabilityMenu(menuInput({ conv, preview: true }))?.plan?.mode).toBe('menu');
    expect(planCapabilityMenu(menuInput({ conv, preview: true }))?.plan?.mode).toBe('menu');
    expect(capabilityStates().get(CONV_KEY).menu).toBeNull();
  });

  it('keeps maxIds independent from maxCards', () => {
    // Two capabilities are usable here; a card limit of 1 must not shrink the menu below them.
    enableMenu({ maxIds: 3, maxCards: 1 });
    const wide = hints({ conv: convOf([userText(TASK)]) }).plan?.ids ?? [];
    expect(wide.length).toBe(2);
    expect(wide.length).toBeGreaterThan(1);
    enableCapability({ menu: { enabled: true, maxIds: 1 }, maxCards: 3 });
    resetCapabilityStatesForTests();
    expect(hints({ conv: convOf([userText(TASK)]) }).plan?.ids.length).toBe(1);
  });
});

describe('the menu under a triage (AC-CG-04)', () => {
  it.each(['hit', 'timeout', 'detached'] as const)('steps aside when the triage says %s', (triage) => {
    expect(planCapabilityMenu(menuInput({ conv: convOf([userText(TASK)]), triage }))).toBeNull();
    expect(counted('capability_menu_superseded')).toBe(1);
  });

  it('still speaks when the triage answered "nothing needed"', () => {
    expect(planCapabilityMenu(menuInput({ conv: convOf([userText(TASK)]), triage: 'none' }))?.plan?.mode)
      .toBe('menu');
  });
});

describe('the menu text (AC-CG-01, CG-INV-6)', () => {
  /** Every three-id combination, because the menu may name any three of the six capabilities. */
  function worstLength(): { ids: CapabilityId[]; length: number } {
    let worst: { ids: CapabilityId[]; length: number } = { ids: [], length: 0 };
    for (let a = 0; a < CAPABILITY_IDS.length; a += 1) {
      for (let b = a + 1; b < CAPABILITY_IDS.length; b += 1) {
        for (let c = b + 1; c < CAPABILITY_IDS.length; c += 1) {
          const ids = [CAPABILITY_IDS[a], CAPABILITY_IDS[b], CAPABILITY_IDS[c]] as CapabilityId[];
          const length = menuBlock(ids).length;
          if (length > worst.length) worst = { ids, length };
        }
      }
    }
    return worst;
  }

  it('keeps the worst three-id combination at or under 318 characters', () => {
    const worst = worstLength();
    expect(worst.ids.length).toBe(3);
    expect(worst.length).toBeLessThanOrEqual(318);
    expect(worst.length).toBeLessThan(CAPABILITY_LIMITS.menuMaxChars);
  });

  it('prints one method and path per id, and the ids in registry order', () => {
    const text = menuBlock(['ai_image', 'tts']);
    const lines = text.split('\n');
    expect(lines[0]).toBe('AragonRouter can also do these over HTTP for this task:');
    expect(lines[1]).toBe(
      'ai_image POST /api/v1/media/images/generations; tts POST /api/v1/media/audio/speech.',
    );
    expect(lines[2]).toBe('Auth: same API key as this LLM connection. Shapes: GET /api/v1/capabilities');
    expect(lines[3]).toBe("Use one only if the user's task needs it.");
    expect(menuBlock(['ai_image']).split('\n')[1]).toBe(
      'ai_image POST /api/v1/media/images/generations.',
    );
  });

  it('deletes tail ids instead of cutting the text when a block would be too long', () => {
    const four = ['audio_search', 'image_search', 'video_search', 'ai_image'] as CapabilityId[];
    expect(menuBlock(four).length).toBeGreaterThan(CAPABILITY_LIMITS.menuMaxChars);
    const fitted = menuTextOf(four);
    expect(fitted?.ids).toEqual(['audio_search', 'image_search', 'video_search']);
    expect(fitted?.text).toBe(menuBlock(fitted?.ids ?? []));
    expect(fitted?.text.length).toBeLessThanOrEqual(CAPABILITY_LIMITS.menuMaxChars);
  });

  it('derives every path from the documented operation, never by hand', () => {
    for (const id of CAPABILITY_IDS) {
      expect(menuBlock([id])).toContain(CAPABILITY_HINTS[id].pathFragment);
    }
  });

  it('still renders when the capability sub-pool is at its minimum of 400 units', () => {
    // `clampCapability` never lets `capabilityUnits` go below 400, so this is the tightest budget a
    // real deployment can have; the worst three-id menu has to fit inside it (spec CG R-CG-11).
    const worst = worstLength();
    const plan: CapabilityPlan = {
      mode: 'menu',
      head: menuBlock(worst.ids),
      items: [],
      ids: [...worst.ids],
      sources: worst.ids.map(() => 'menu' as const),
      version: CAPABILITY_CARD_VERSION,
    };
    const out = composeInjection({
      review: null,
      pinned: [],
      related: [],
      genes: [],
      notice: null,
      capability: plan,
      limits: { ...LIMITS, capabilityUnits: 400 },
    });
    expect(out.plan.degraded).toEqual([]);
    expect(out.text).toContain('AragonRouter can also do these over HTTP for this task');
    expect(out.text).toContain('mode="menu"');
  });
});
