/**
 * AC-28 (Studio part): an unavailable capability shows the reason and a greyed form and reveals
 * nothing about the upstream; the quota meter turns red and the submit button disables when
 * nothing is left, and says when it resets.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { UnavailableReason } from '@/components/console/capability-types';
import { ImageTab } from '@/components/console/media/ImageTab';
import { QuotaMeter, QuotaNote, quotaBlockText } from '@/components/console/media/QuotaMeter';
import { SearchTab } from '@/components/console/media/SearchTab';
import { UnavailableNotice } from '@/components/console/media/UnavailableNotice';
import { VideoTab } from '@/components/console/media/VideoTab';
import { VoiceTab } from '@/components/console/media/VoiceTab';
import { formatResetTime, quotaBlock } from '@/components/console/media/studio-state';
import { en, renderZh, zh } from '../support/i18n';
import { attrOf, buttonsWithText, openTags, textOf } from './support/html';
import {
  FORBIDDEN_STUDIO_TERMS,
  allCapabilities,
  capabilityFixture,
} from './support/fixtures';

const REASONS: ReadonlyArray<{ reason: UnavailableReason; title: string; body: string }> = [
  {
    reason: 'capability_disabled',
    title: 'media.unavailable.disabledTitle',
    body: 'media.unavailable.disabledBody',
  },
  {
    reason: 'tier_denied',
    title: 'media.unavailable.tierDeniedTitle',
    body: 'media.unavailable.tierDeniedBody',
  },
  {
    reason: 'capability_not_configured',
    title: 'media.unavailable.notConfiguredTitle',
    body: 'media.unavailable.notConfiguredBody',
  },
];

/**
 * The visible text may not mention any forbidden term; the markup (attributes included) may not
 * either, except for the address of the SVG namespace every icon carries.
 */
function expectNoUpstreamInfo(html: string): void {
  const text = textOf(html);
  const withoutNamespaces = html.replace(/xmlns="[^"]*"/g, '');
  for (const term of FORBIDDEN_STUDIO_TERMS) {
    expect(text, String(term)).not.toMatch(term);
    expect(withoutNamespaces, String(term)).not.toMatch(term);
  }
}

describe('UnavailableNotice', () => {
  it('gives each reason its own title and body, and nothing about the upstream', () => {
    for (const { reason, title, body } of REASONS) {
      const html = renderToStaticMarkup(<UnavailableNotice reason={reason} />);
      expect(html, reason).toContain(`data-reason="${reason}"`);
      expect(textOf(html), reason).toContain(en(title as Parameters<typeof en>[0]));
      expect(textOf(html), reason).toContain(en(body as Parameters<typeof en>[0]));
      expect(textOf(html), reason).toContain(en('media.unavailable.otherSections'));
      expectNoUpstreamInfo(html);
    }
  });

  it('reads an unknown reason as "not set up yet"', () => {
    const html = renderToStaticMarkup(<UnavailableNotice reason={null} />);
    expect(html).toContain('data-reason="capability_not_configured"');
    expect(textOf(html)).toContain(en('media.unavailable.notConfiguredBody'));
  });

  it('says the same in Chinese', () => {
    const html = renderZh(<UnavailableNotice reason="tier_denied" />);
    expect(textOf(html)).toContain(zh('media.unavailable.tierDeniedBody'));
    expect(textOf(html)).toContain('管理员');
  });

  it('is a polite status, not an alarm', () => {
    expect(renderToStaticMarkup(<UnavailableNotice reason="capability_disabled" />)).toContain(
      'role="status"',
    );
  });
});

describe('every tab greys its form and shows the notice when the capability is unavailable', () => {
  for (const { reason, body } of REASONS) {
    it(`image, video and voice tabs for ${reason}`, () => {
      const tabs = [
        <ImageTab
          key="image"
          capability={capabilityFixture('ai_image', { available: false, unavailableReason: reason })}
          onSpent={() => undefined}
          handoff={null}
          onHandoff={() => undefined}
        />,
        <VideoTab
          key="video"
          capability={capabilityFixture('ai_video', { available: false, unavailableReason: reason })}
          onSpent={() => undefined}
          handoff={null}
          onHandoff={() => undefined}
        />,
        <VoiceTab
          key="voice"
          capability={capabilityFixture('tts', { available: false, unavailableReason: reason })}
          onSpent={() => undefined}
          handoff={null}
          onHandoff={() => undefined}
        />,
      ];
      for (const tab of tabs) {
        const html = renderToStaticMarkup(tab);
        expect(html).toContain('<fieldset disabled=""');
        expect(textOf(html)).toContain(en(body as Parameters<typeof en>[0]));
        expectNoUpstreamInfo(html);
        const submit = openTags(html, 'button').find((tag) => attrOf(tag, 'type') === 'submit');
        expect(attrOf(submit ?? '', 'disabled')).not.toBeNull();
      }
    });
  }

  it('treats a capability the server did not list like one that is not set up', () => {
    const html = renderToStaticMarkup(
      <ImageTab capability={undefined} onSpent={() => undefined} handoff={null} onHandoff={() => undefined} />,
    );
    expect(textOf(html)).toContain(en('media.unavailable.notConfiguredBody'));
    expect(html).toContain('<fieldset disabled=""');
  });

  it('greys the search form and shows the notice for an unavailable search', () => {
    const capabilities = allCapabilities().map((capability) =>
      capability.id === 'image_search'
        ? capabilityFixture('image_search', { available: false, unavailableReason: 'tier_denied' })
        : capability,
    );
    const html = renderToStaticMarkup(
      <SearchTab capabilities={capabilities} onSpent={() => undefined} onSaved={() => undefined} />,
    );
    expect(html).toContain('<fieldset disabled=""');
    expect(textOf(html)).toContain(en('media.unavailable.tierDeniedBody'));
    expectNoUpstreamInfo(html);
  });

  it('leaves an available tab fully enabled', () => {
    const html = renderToStaticMarkup(
      <ImageTab
        capability={capabilityFixture('ai_image')}
        onSpent={() => undefined}
        handoff={null}
        onHandoff={() => undefined}
      />,
    );
    expect(html).not.toContain('<fieldset disabled=""');
    const submit = buttonsWithText(html, 'Generate')[0] ?? '';
    expect(attrOf(submit, 'disabled')).toBeNull();
  });
});

describe('QuotaMeter in the header', () => {
  it('shows used over limit per available capability and when it resets', () => {
    const html = renderToStaticMarkup(<QuotaMeter capabilities={allCapabilities()} />);
    expect(textOf(html)).toContain('3 of 20 images');
    expect(textOf(html)).toContain(en('media.cap.aiVideo'));
    // The reset is worded in the member's own time zone; the UTC rule is only the hover text.
    expect(html).toContain(`title="${en('media.quota.resets')}"`);
    const time = formatResetTime(allCapabilities()[0]?.quota.resetsAt ?? 0, 'en');
    expect(textOf(html)).toContain(en('media.quota.resetsAt', { time: time ?? '' }));
    expect(textOf(html)).not.toContain('UTC');
  });

  it('leaves the reset line out when nothing can run out or the instant is unknown', () => {
    const unlimited = renderToStaticMarkup(
      <QuotaMeter capabilities={[capabilityFixture('ai_image', { dailyLimit: 0, used: 12 })]} />,
    );
    expect(textOf(unlimited)).not.toContain('Quota resets at');
    const noInstant = capabilityFixture('ai_image');
    noInstant.quota.resetsAt = 0;
    const unset = renderToStaticMarkup(<QuotaMeter capabilities={[noInstant]} />);
    expect(textOf(unset)).not.toContain('Quota resets at');
    expect(textOf(renderToStaticMarkup(<QuotaNote quota={noInstant.quota} cost={1} />))).not.toContain(
      'resets at',
    );
  });

  it('shows only the capabilities the member can use', () => {
    const capabilities = [
      capabilityFixture('ai_image'),
      capabilityFixture('ai_video', { available: false, unavailableReason: 'tier_denied' }),
    ];
    const html = renderToStaticMarkup(<QuotaMeter capabilities={capabilities} />);
    expect(textOf(html)).toContain(en('media.cap.aiImage'));
    expect(textOf(html)).not.toContain(en('media.cap.aiVideo'));
  });

  it('renders nothing when no capability is available', () => {
    const none = [capabilityFixture('ai_image', { available: false })];
    expect(renderToStaticMarkup(<QuotaMeter capabilities={none} />)).toBe('');
  });

  it('turns a used-up capability red and says so in words', () => {
    const html = renderToStaticMarkup(
      <QuotaMeter capabilities={[capabilityFixture('ai_image', { dailyLimit: 5, used: 5 })]} />,
    );
    expect(html).toContain('data-tone="exhausted"');
    expect(html).toContain('--danger-text');
    expect(textOf(html)).toContain(en('media.quota.srExhausted'));
  });

  it('warns amber near the limit and stays calm with room left', () => {
    const near = renderToStaticMarkup(
      <QuotaMeter capabilities={[capabilityFixture('ai_image', { dailyLimit: 10, used: 9 })]} />,
    );
    expect(near).toContain('data-tone="warning"');
    expect(textOf(near)).toContain(en('media.quota.srWarning'));
    const calm = renderToStaticMarkup(
      <QuotaMeter capabilities={[capabilityFixture('ai_image', { dailyLimit: 10, used: 1 })]} />,
    );
    expect(calm).toContain('data-tone="ok"');
  });

  it('shows an unlimited capability without a bar', () => {
    const html = renderToStaticMarkup(
      <QuotaMeter capabilities={[capabilityFixture('ai_image', { dailyLimit: 0, used: 12 })]} />,
    );
    expect(textOf(html)).toContain('12 images, no limit');
    expect(html).not.toContain('role="progressbar"');
  });

  it('is announced in Chinese too', () => {
    const html = renderZh(<QuotaMeter capabilities={allCapabilities()} />);
    expect(html).toContain(`title="${zh('media.quota.resets')}"`);
    const time = formatResetTime(allCapabilities()[0]?.quota.resetsAt ?? 0, 'zh-CN');
    expect(textOf(html)).toContain(zh('media.quota.resetsAt', { time: time ?? '' }));
  });
});

describe('an exhausted quota blocks the submit and states the reset (AC-28)', () => {
  const exhausted = capabilityFixture('ai_image', { dailyLimit: 20, used: 20 });

  it('disables the image submit button and writes the UTC reset next to it', () => {
    const html = renderToStaticMarkup(
      <ImageTab capability={exhausted} onSpent={() => undefined} handoff={null} onHandoff={() => undefined} />,
    );
    const submit = buttonsWithText(html, 'Generate')[0] ?? '';
    expect(attrOf(submit, 'disabled')).not.toBeNull();
    expect(textOf(html)).toContain(en('media.quota.exhaustedNote'));
    expect(html).toContain('data-tone="exhausted"');
    expect(html).toContain('--danger-text');
  });

  it('disables the video and voice submits as well', () => {
    const video = renderToStaticMarkup(
      <VideoTab
        capability={capabilityFixture('ai_video', { dailyLimit: 5, used: 5 })}
        onSpent={() => undefined}
        handoff={null}
        onHandoff={() => undefined}
      />,
    );
    expect(attrOf(buttonsWithText(video, 'Create video')[0] ?? '', 'disabled')).not.toBeNull();
    const voice = renderToStaticMarkup(
      <VoiceTab
        capability={capabilityFixture('tts', { dailyLimit: 50, used: 50 })}
        onSpent={() => undefined}
        handoff={null}
        onHandoff={() => undefined}
      />,
    );
    expect(attrOf(buttonsWithText(voice, 'Synthesize')[0] ?? '', 'disabled')).not.toBeNull();
    expect(textOf(voice)).toContain(en('media.quota.exhaustedNote'));
  });

  it('keeps the submit enabled while some quota is left, and for an unlimited one', () => {
    for (const quota of [{ dailyLimit: 20, used: 19 }, { dailyLimit: 0, used: 400 }]) {
      const html = renderToStaticMarkup(
        <ImageTab
          capability={capabilityFixture('ai_image', quota)}
          onSpent={() => undefined}
          handoff={null}
          onHandoff={() => undefined}
        />,
      );
      expect(attrOf(buttonsWithText(html, 'Generate')[0] ?? '', 'disabled')).toBeNull();
      expect(html).not.toContain('data-tone="exhausted"');
    }
  });

  it('explains an insufficient quota with the numbers', () => {
    const quota = capabilityFixture('ai_image', { dailyLimit: 20, used: 18 }).quota;
    expect(quotaBlock(quota, 3)).toBe('insufficient');
    expect(quotaBlockText(en, 'insufficient', quota, 3)).toBe(
      'Only 2 left today and this needs 3. Lower it, or wait for the reset.',
    );
    const html = renderToStaticMarkup(<QuotaNote quota={quota} cost={3} />);
    expect(textOf(html)).toContain('Only 2 left today');
    expect(html).toContain('aria-live="polite"');
  });

  it('writes the reset in Chinese as well', () => {
    const html = renderZh(<QuotaNote quota={exhausted.quota} cost={1} />);
    const time = formatResetTime(exhausted.quota.resetsAt, 'zh-CN');
    expect(textOf(html)).toContain(zh('media.quota.resetsAt', { time: time ?? '' }));
    expect(textOf(html)).toContain('额度已用完');
  });
});
