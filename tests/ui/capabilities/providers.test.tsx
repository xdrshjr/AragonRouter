/**
 * AC-28 (admin part), upstreams: the form rendered from the preset's declared fields (the TTS
 * `resourceId` choice, the video custom-model fields), the upstream cards, the pool bar and the
 * delete-upstream dialog that states how many credentials and live jobs go with it.
 */

import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DeleteProviderNotice } from '@/components/console/capabilities/DeleteProviderDialog';
import { PoolBar } from '@/components/console/capabilities/PoolBar';
import { PresetFields } from '@/components/console/capabilities/PresetFields';
import { ProviderBadges } from '@/components/console/capabilities/ProviderBadges';
import { ProviderCard, type ProviderCardActions } from '@/components/console/capabilities/ProviderCard';
import { ProviderList, type ProviderListActions } from '@/components/console/capabilities/ProviderList';
import {
  ChoiceCards,
  ProviderDetailsFields,
} from '@/components/console/capabilities/ProviderFormSections';
import { EgressSection } from '@/components/console/capabilities/ProviderDrawer';
import { applyPreset, emptyDraft, validateDraft } from '@/components/console/capabilities/provider-form';
import { en, renderZh } from '../support/i18n';
import {
  NOW,
  TTS_PRESET,
  VIDEO_PRESET,
  capability,
  provider,
} from './support/fixtures';

const render = (node: ReactElement): string => renderToStaticMarkup(node);

const CARD_ACTIONS: ProviderCardActions = {
  onOpen: () => undefined,
  onToggle: () => undefined,
  onMove: () => undefined,
  onProbe: () => undefined,
  onLiveTest: () => undefined,
  onEgress: () => undefined,
  onDelete: () => undefined,
};

const LIST_ACTIONS: ProviderListActions = { ...CARD_ACTIONS, onCreate: () => undefined };

describe('PresetFields renders what the preset declares', () => {
  it('draws the TTS resourceId as a drop-down of exactly the three resources', () => {
    const html = render(
      <PresetFields
        preset={TTS_PRESET}
        values={{ resourceId: 'seed-tts-2.0', defaultVoice: '' }}
        problems={{}}
        disabled={false}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('Resource id');
    expect(html).toContain('<select');
    for (const choice of ['seed-tts-2.0', 'seed-tts-1.0', 'seed-tts-1.0-concurr']) {
      expect(html).toContain(`<option value="${choice}"`);
    }
    expect(html.match(/<option/g)).toHaveLength(3);
    expect(html).toContain('Must match the voice generation activated on the account');
    // The voice is optional free text, so it is an input, not a choice.
    expect(html).toContain('Default voice');
    expect(html).toContain('<input');
  });

  it('hides the custom-model fields for a stock video model and shows them for "custom"', () => {
    const stock = render(
      <PresetFields
        preset={VIDEO_PRESET}
        values={{ defaultModel: 'doubao-seedance-2-0-260128', customModel: '', customProfile: 'text_only' }}
        problems={{}}
        disabled={false}
        onChange={() => undefined}
      />,
    );
    expect(stock).toContain('Default model');
    expect(stock).not.toContain('Custom model id');
    expect(stock).not.toContain('Custom model capabilities');
    // The "custom" choice is labelled for people, not left as a token.
    expect(stock).toContain('Custom model…');

    const custom = render(
      <PresetFields
        preset={VIDEO_PRESET}
        values={{ defaultModel: 'custom', customModel: '', customProfile: 'text_only' }}
        problems={{ customModel: 'required' }}
        disabled={false}
        onChange={() => undefined}
      />,
    );
    expect(custom).toContain('Custom model id');
    expect(custom).toContain('Custom model capabilities');
    expect(custom).toContain('This setting is required.');
    expect(custom).toContain('aria-invalid="true"');
  });

  it('renders nothing for a preset with no fields (the search presets)', () => {
    const html = render(
      <PresetFields
        preset={{ ...TTS_PRESET, params: [] }}
        values={{}}
        problems={{}}
        disabled={false}
        onChange={() => undefined}
      />,
    );
    expect(html).toBe('');
  });

  it('reads in Chinese', () => {
    const html = renderZh(
      <PresetFields
        preset={TTS_PRESET}
        values={{ resourceId: 'seed-tts-2.0', defaultVoice: '' }}
        problems={{}}
        disabled={false}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('资源 ID');
    expect(html).toContain('默认音色');
  });
});

describe('the upstream form', () => {
  it('asks for a name, the preset fields, the advanced settings and whether it starts enabled', () => {
    const draft = { ...applyPreset(emptyDraft(), TTS_PRESET), name: '' };
    const html = render(
      <ProviderDetailsFields
        draft={draft}
        preset={TTS_PRESET}
        problems={validateDraft(draft, TTS_PRESET)}
        isBusy={false}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('Name');
    expect(html).toContain('This field is required.');
    expect(html).toContain('Resource id');
    // The base URL lives under "Advanced" with the SSRF explanation.
    expect(html).toContain('<details');
    expect(html).toContain('Advanced');
    expect(html).toContain('Base URL');
    expect(html).toContain('Private and internal addresses are refused');
    expect(html).toContain('placeholder="https://openspeech.bytedance.com"');
    expect(html).toContain('Timeout (seconds)');
    expect(html).toContain('Keys tried per request');
    expect(html).toContain('Enable immediately');
  });

  it('opens the advanced section by itself when a setting inside it has a problem', () => {
    const draft = { ...applyPreset(emptyDraft(), TTS_PRESET), name: 'Speech', timeoutSeconds: '0' };
    const html = render(
      <ProviderDetailsFields
        draft={draft}
        preset={TTS_PRESET}
        problems={validateDraft(draft, TTS_PRESET)}
        isBusy={false}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('<details open=""');
    expect(html).toContain('Enter a whole number within the range shown.');
  });

  it('offers the capabilities and presets as radio cards', () => {
    const html = render(
      <ChoiceCards
        label="Capability"
        value="tts"
        items={[
          { value: 'ai_image', title: 'AI image' },
          { value: 'tts', title: 'Speech', description: 'Synthesises one character' },
        ]}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain('Synthesises one character');
  });
});

describe('PoolBar', () => {
  it('draws only the segments that have keys and repeats each one as a word and a number', () => {
    const html = render(
      <PoolBar pool={{ total: 4, available: 2, cooling: 1, failed: 1, disabled: 0, expired: 0 }} />,
    );
    expect(html).toContain('Available');
    expect(html).toContain('Cooling');
    expect(html).toContain('Failed');
    expect(html).not.toContain('Disabled');
    expect(html).toContain('width:50%');
    expect(html).toContain('width:25%');
    expect(html).toContain('Pool of 4 keys by state');
  });

  it('gives an empty pool its next step instead of an empty bar', () => {
    const html = render(
      <PoolBar pool={{ total: 0, available: 0, cooling: 0, failed: 0, disabled: 0, expired: 0 }} />,
    );
    expect(html).toContain('No keys yet. Add one to start serving.');
    expect(html).not.toContain('role="img"');
  });
});

describe('ProviderBadges', () => {
  it('shows the last probe, the missing live test and the egress', () => {
    const html = render(<ProviderBadges provider={provider()} now={NOW} />);
    expect(html).toContain('OK');
    expect(html).toContain('120 ms');
    expect(html).toContain('3 min ago');
    expect(html).toContain('Not live-tested');
    expect(html).toContain('Direct');
  });

  it('says a passing ARK probe only proves the key, until a live test passed', () => {
    const probed = render(<ProviderBadges provider={provider()} now={NOW} />);
    expect(probed).toContain('Whether the model is activated on this account is only proven by a live test');
    const proven = render(
      <ProviderBadges provider={provider({ lastLive: { ok: true, at: NOW - 7_200_000 } })} now={NOW} />,
    );
    expect(proven).toContain('Live-tested · 2 h ago');
    expect(proven).not.toContain('only proven by a live test');
    const other = render(
      <ProviderBadges provider={provider({ preset: 'pexels', capabilityId: 'video_search' })} now={NOW} />,
    );
    expect(other).not.toContain('only proven by a live test');
  });

  it('shows a failing probe in red with its outcome, and an airport pool with its size', () => {
    const html = render(
      <ProviderBadges
        now={NOW}
        provider={provider({
          lastTest: { outcome: 'invalid_credentials', at: NOW - 10_000, latencyMs: null, reason: null },
          egress: {
            mode: 'airport',
            strategy: 'failover',
            airportCount: 2,
            pinnedNodeName: null,
            allowDirectFallback: false,
          },
        })}
      />,
    );
    expect(html).toContain('border-danger/40');
    expect(html).toContain('Invalid key');
    expect(html).toContain('Airport pool ×2 · Failover');
  });
});

describe('ProviderCard and ProviderList', () => {
  it('shows name, preset, switch, pool, proofs and the actions of an upstream', () => {
    const html = render(
      <ProviderCard
        provider={provider()}
        presetLabel="Volcengine ARK Seedream"
        now={NOW}
        canMoveUp={false}
        canMoveDown
        isPending={false}
        actions={CARD_ACTIONS}
      />,
    );
    expect(html).toContain('Seedream main');
    expect(html).toContain('Volcengine ARK Seedream');
    expect(html).toContain('Enable upstream Seedream main');
    expect(html).toContain('Test Seedream main');
    expect(html).toContain('Edit Seedream main');
    expect(html).toContain('Egress of Seedream main');
    expect(html).toContain('Delete Seedream main');
    // Moving up is impossible for the first one; moving down is not.
    expect(html).toMatch(/disabled=""[^>]*aria-label="Move Seedream main up/);
    expect(html).not.toMatch(/disabled=""[^>]*aria-label="Move Seedream main down/);
  });

  it('lists upstreams grouped under their capability, with the failover order stated', () => {
    const html = render(
      <ProviderList
        capabilities={[capability(), capability({ id: 'tts', label: { en: 'Speech', zh: '语音合成' } })]}
        providers={[provider(), provider({ id: 'prov-2', name: 'Seedream backup', position: 1 })]}
        presets={[]}
        filter="all"
        onFilterChange={() => undefined}
        now={NOW}
        pendingIds={new Set()}
        actions={LIST_ACTIONS}
      />,
    );
    expect(html).toContain('AI image generation');
    expect(html).toContain('Seedream backup');
    expect(html).toContain('Tried from top to bottom');
    expect(html).toContain('New upstream');
    expect(html).toContain('aria-pressed="true"');
  });

  it('gives an empty list its next step', () => {
    const html = render(
      <ProviderList
        capabilities={[capability()]}
        providers={[]}
        presets={[]}
        filter="all"
        onFilterChange={() => undefined}
        now={NOW}
        pendingIds={new Set()}
        actions={LIST_ACTIONS}
      />,
    );
    expect(html).toContain('No upstream here yet');
    expect(html).toContain('Add an upstream');
    expect(html).toContain('paste its keys and run the test');
  });
});

describe('DeleteProviderNotice', () => {
  it('states how many credentials and live jobs go with the upstream', () => {
    const html = render(
      <DeleteProviderNotice
        provider={provider({
          name: 'Seedance',
          liveJobs: 2,
          pool: { total: 7, available: 7, cooling: 0, failed: 0, disabled: 0, expired: 0 },
        })}
      />,
    );
    expect(html).toContain('together with its 7 keys');
    expect(html).toContain('marks its 2 live jobs as cancelled');
    expect(html).toContain('keep running and billing');
    expect(html).toContain('cannot be undone');
  });

  it('leaves out the billing warning when no job is live', () => {
    const html = render(<DeleteProviderNotice provider={provider({ liveJobs: 0 })} />);
    expect(html).toContain('its 4 keys');
    expect(html).not.toContain('keep running and billing');
  });

  it('writes the consequence in Chinese', () => {
    const html = renderZh(<DeleteProviderNotice provider={provider({ name: 'Seedance', liveJobs: 3 })} />);
    expect(html).toContain('将删除 Seedance，连同它的 4 把凭证，并把 3 个进行中的任务标记为取消');
    expect(html).toContain('仍会继续运行并计费');
    expect(html).toContain('不可恢复');
  });
});

describe('EgressSection', () => {
  it('explains that probes and live tests leave through the same route as real traffic', () => {
    const html = render(<EgressSection provider={provider()} onEdit={() => undefined} />);
    expect(html).toContain('Direct');
    expect(html).toContain('a passing probe means real traffic gets through too');
    expect(html).toContain('Edit egress binding');
  });

  it('says an empty airport pool fails instead of falling back to the server address', () => {
    const html = render(
      <EgressSection
        onEdit={() => undefined}
        provider={provider({
          egress: {
            mode: 'airport',
            strategy: 'round-robin',
            airportCount: 1,
            pinnedNodeName: 'HK-01',
            allowDirectFallback: false,
          },
        })}
      />,
    );
    expect(html).toContain('Airport pool ×1 · Round robin');
    expect(html).toContain('Pinned: HK-01');
    expect(html).toContain('never falls back to the server IP');
  });
});
