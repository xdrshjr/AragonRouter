/**
 * Asset cards, the viewer, the image and voice tabs and the page shell: what a member sees and
 * which same-origin URLs every player, picture and link uses.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AssetCard, expiryText } from '@/components/console/media/AssetCard';
import { AssetViewer, AssetViewerBody } from '@/components/console/media/AssetViewer';
import { ImageTab } from '@/components/console/media/ImageTab';
import { LibraryTab } from '@/components/console/media/LibraryTab';
import { MediaStudio } from '@/components/console/media/MediaStudio';
import { VoiceSelect, visibleVoiceGroups } from '@/components/console/media/VoiceSelect';
import { VoiceTab } from '@/components/console/media/VoiceTab';
import { readImageLimits, readSpeechLimits } from '@/components/console/media/studio-limits';
import { en, renderZh, zh } from '../support/i18n';
import { attrOf, openTags, radiosByValue, radiosOf, textOf } from './support/html';
import { NOW, assetFixture, capabilityFixture } from './support/fixtures';

const ASSET_URL = '/api/v1/media/assets/0b8f1c6e-6d2a-4f6e-9a3a-1d9d1b5f4a11';

function renderCard(asset = assetFixture(), actions = {}, now = NOW): string {
  return renderToStaticMarkup(<AssetCard asset={asset} now={now} actions={actions} onOpen={() => undefined} />);
}

describe('an asset card', () => {
  it('shows a picture from its same-origin URL and opens the viewer on click', () => {
    const html = renderCard();
    const image = openTags(html, 'img')[0] ?? '';
    expect(attrOf(image, 'src')).toBe('/api/v1/media/assets/asset-1');
    expect(attrOf(image, 'alt')).toBe('A calm lake');
    expect(attrOf(image, 'loading')).toBe('lazy');
    expect(html).toContain('aria-label="Open: A calm lake"');
    expect(html).not.toMatch(/(src|href)="https?:\/\//);
  });

  it('plays a video and an audio clip from the same-origin URL', () => {
    const video = renderCard(assetFixture({ kind: 'video', mime: 'video/mp4', url: '/api/v1/media/assets/v1' }));
    expect(attrOf(openTags(video, 'video')[0] ?? '', 'src')).toBe('/api/v1/media/assets/v1');
    const audio = renderCard(assetFixture({ kind: 'audio', mime: 'audio/mpeg', url: '/api/v1/media/assets/a1' }));
    expect(attrOf(openTags(audio, 'audio')[0] ?? '', 'src')).toBe('/api/v1/media/assets/a1');
    expect(attrOf(openTags(audio, 'audio')[0] ?? '', 'controls')).not.toBeNull();
  });

  it('downloads through the asset URL with the download attribute', () => {
    const link = openTags(renderCard(), 'a')[0] ?? '';
    expect(attrOf(link, 'href')).toBe('/api/v1/media/assets/asset-1');
    expect(attrOf(link, 'download')).toBe('A-calm-lake.png');
  });

  it('always offers download and copy link, and only the actions it is given', () => {
    const plain = renderCard();
    expect(plain).toContain(`aria-label="${en('media.asset.download')}"`);
    expect(plain).toContain(`aria-label="${en('media.asset.copyLink')}"`);
    expect(plain).not.toContain(en('media.asset.useReference'));
    expect(plain).not.toContain(`aria-label="${en('media.asset.delete')}"`);

    const full = renderCard(assetFixture(), {
      onDelete: () => undefined,
      onUseAsReference: () => undefined,
      onUseAsFirstFrame: () => undefined,
      onUseAsLastFrame: () => undefined,
    });
    for (const key of ['media.asset.useReference', 'media.asset.useFirstFrame', 'media.asset.useLastFrame', 'media.asset.delete'] as const) {
      expect(full, key).toContain(`aria-label="${en(key)}"`);
    }
  });

  it('offers the "use as" hand-offs for pictures only', () => {
    const audio = renderCard(assetFixture({ kind: 'audio', mime: 'audio/mpeg' }), {
      onUseAsReference: () => undefined,
      onUseAsFirstFrame: () => undefined,
      onUseAsLastFrame: () => undefined,
    });
    expect(audio).not.toContain(en('media.asset.useReference'));
    expect(audio).not.toContain(en('media.asset.useFirstFrame'));
  });

  it('counts down to expiry and warns inside the last day', () => {
    expect(textOf(renderCard())).toContain('Expires in 6 d');
    const soon = renderCard(assetFixture({ expiresAt: NOW + 5 * 3_600_000 }));
    expect(textOf(soon)).toContain('Expires in 5 h');
    expect(soon).toContain('--warning-soft');
    expect(textOf(renderCard(assetFixture({ expiresAt: NOW - 1 })))).toContain('Expired');
    expect(textOf(renderCard(assetFixture({ expiresAt: null })))).toContain('Kept');
  });

  it('words every countdown in both languages', () => {
    expect(expiryText(en, NOW + 3 * 86_400_000, NOW)).toBe('Expires in 3 d');
    expect(expiryText(zh, NOW + 3 * 86_400_000, NOW)).toBe('3 天后到期');
    expect(expiryText(zh, NOW + 90_000, NOW)).toBe('1 分钟后到期');
    expect(expiryText(zh, NOW + 5_000, NOW)).toBe('不到 1 分钟后到期');
    expect(expiryText(zh, null, NOW)).toBe('长期保留');
  });

  it('labels an untitled file', () => {
    expect(textOf(renderCard(assetFixture({ title: null })))).toContain(en('media.asset.untitled'));
  });

  it('is translated', () => {
    const html = renderZh(<AssetCard asset={assetFixture()} now={NOW} actions={{}} />);
    expect(html).toContain(`aria-label="${zh('media.asset.download')}"`);
    expect(textOf(html)).toContain('6 天后到期');
  });
});

describe('the viewer', () => {
  const body = (position: number, total: number) =>
    renderToStaticMarkup(
      <AssetViewerBody
        asset={assetFixture()}
        position={position}
        total={total}
        actions={{ onUseAsReference: () => undefined }}
        onClose={() => undefined}
        onPrevious={() => undefined}
        onNext={() => undefined}
      />,
    );

  it('is a labelled modal dialog showing the picture at full size from its URL', () => {
    const html = body(1, 1);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toMatch(/aria-labelledby="[^"]+"/);
    expect(attrOf(openTags(html, 'img')[0] ?? '', 'src')).toBe('/api/v1/media/assets/asset-1');
    expect(textOf(html)).toContain('Image viewer: A calm lake');
  });

  it('can be closed with a labelled button (Esc is the shared dialog behaviour)', () => {
    expect(body(1, 1)).toContain(`aria-label="${en('media.viewer.close')}"`);
  });

  it('steps through a set only when there is more than one picture', () => {
    const many = body(2, 3);
    expect(many).toContain(`aria-label="${en('media.viewer.previous')}"`);
    expect(many).toContain(`aria-label="${en('media.viewer.next')}"`);
    expect(textOf(many)).toContain('2 of 3');
    const single = body(1, 1);
    expect(single).not.toContain(en('media.viewer.next'));
  });

  it('carries the same actions as the card, "use as reference image" included', () => {
    expect(body(1, 1)).toContain(`aria-label="${en('media.asset.useReference')}"`);
  });

  it('renders nothing while closed or without a picture', () => {
    const closed = renderToStaticMarkup(
      <AssetViewer assets={[assetFixture()]} index={null} actions={{}} onClose={() => undefined} onIndexChange={() => undefined} />,
    );
    expect(closed).toBe('');
    const empty = renderToStaticMarkup(
      <AssetViewer assets={[]} index={0} actions={{}} onClose={() => undefined} onIndexChange={() => undefined} />,
    );
    expect(empty).toBe('');
  });
});

describe('the image tab', () => {
  const capability = capabilityFixture('ai_image');
  const limits = readImageLimits(capability.limits);

  function renderImage(handoff: Parameters<typeof ImageTab>[0]['handoff'] = null, cap = capability): string {
    return renderToStaticMarkup(
      <ImageTab capability={cap} onSpent={() => undefined} handoff={handoff} onHandoff={() => undefined} />,
    );
  }

  it('shows one size card per size of the limits, the default chosen', () => {
    const html = renderImage();
    const radios = radiosOf(html);
    for (const size of limits.sizes) expect(radios.map((r) => r.value), size).toContain(size);
    expect(radios.find((r) => r.value === limits.defaultSize)?.checked).toBe(true);
    expect(textOf(html)).toContain('1024 x 1024');
  });

  it('offers a count of 1 to the limit, defaulting to 1', () => {
    const counts = radiosByValue(renderImage(), ['1', '2', '3', '4', '5']);
    expect(Object.keys(counts).sort()).toEqual(['1', '2', '3', '4']);
    expect(counts['1']?.checked).toBe(true);
  });

  it('counts the prompt against its limit and shows the watermark and reference fields', () => {
    const html = renderImage();
    expect(textOf(html)).toContain(`0/${limits.promptMaxChars}`);
    expect(textOf(html)).toContain(en('media.image.watermarkLabel'));
    expect(textOf(html)).toContain(en('media.image.referenceLabel'));
    expect(textOf(html)).toContain('merge them into one first');
    expect(attrOf(openTags(html, 'input').find((t) => attrOf(t, 'type') === 'file') ?? '', 'accept')).toBe(
      'image/jpeg,image/png,image/webp',
    );
  });

  it('hides the reference field when the capability takes no reference', () => {
    const none = { ...capability, limits: { ...capability.limits, maxReferenceImages: 0 } };
    expect(textOf(renderImage(null, none))).not.toContain(en('media.image.referenceLabel'));
  });

  it('opens on the empty state that says what to do next', () => {
    const html = renderImage();
    expect(textOf(html)).toContain(en('media.image.emptyTitle'));
    expect(textOf(html)).toContain(en('media.image.emptyBody'));
  });

  it('fills the reference with the asset URL from "use as reference image" (AC-28)', () => {
    const html = renderImage({ nonce: 1, target: 'imageReference', url: ASSET_URL });
    expect(openTags(html, 'input').map((tag) => attrOf(tag, 'value'))).toContain(ASSET_URL);
    expect(html).toContain(`src="${ASSET_URL}"`);
    expect(textOf(html)).toContain(en('media.reference.fromAssets'));
  });

  it('ignores a hand-off that belongs to the video form', () => {
    const html = renderImage({ nonce: 2, target: 'firstFrame', url: ASSET_URL });
    expect(html).not.toContain(ASSET_URL);
  });

  it('is translated', () => {
    const html = renderZh(
      <ImageTab capability={capability} onSpent={() => undefined} handoff={null} onHandoff={() => undefined} />,
    );
    expect(textOf(html)).toContain('提示词');
    expect(textOf(html)).toContain('你的图片会出现在这里');
    expect(textOf(html)).toContain('生成');
  });
});

describe('the voice tab', () => {
  const capability = capabilityFixture('tts');
  const limits = readSpeechLimits(capability.limits);
  const html = renderToStaticMarkup(
    <VoiceTab capability={capability} onSpent={() => undefined} handoff={null} onHandoff={() => undefined} />,
  );

  it('counts the text against the limit', () => {
    expect(textOf(html)).toContain(`0/${limits.maxChars}`);
  });

  it('groups the voices of the limits by language and category in a select', () => {
    const groups = [...html.matchAll(/<optgroup label="([^"]*)"/g)].map((match) => match[1]);
    expect(groups.length).toBeGreaterThan(2);
    expect(groups.some((label) => label?.startsWith('Chinese'))).toBe(true);
    expect(groups.some((label) => label?.startsWith('English'))).toBe(true);
    expect([...html.matchAll(/<option /g)]).toHaveLength(limits.voices.length);
  });

  it('selects the default voice', () => {
    const selected = [...html.matchAll(/<option value="([^"]+)" selected=""/g)].map((m) => m[1]);
    expect(selected).toEqual([limits.defaultVoice]);
  });

  it('offers a speed slider from 0.5 to 2 and searches the voices', () => {
    const range = openTags(html, 'input').find((tag) => attrOf(tag, 'type') === 'range') ?? '';
    expect(attrOf(range, 'min')).toBe('0.5');
    expect(attrOf(range, 'max')).toBe('2');
    expect(attrOf(range, 'value')).toBe('1');
    expect(openTags(html, 'input').some((tag) => attrOf(tag, 'type') === 'search')).toBe(true);
    expect(textOf(html)).toContain('1.0x');
  });

  it('keeps the chosen voice listed while a search would hide it', () => {
    const groups = visibleVoiceGroups(limits.voices, 'zzzz-no-such-voice', limits.defaultVoice ?? '');
    expect(groups).toHaveLength(1);
    expect(groups[0]?.voices.map((voice) => voice.id)).toEqual([limits.defaultVoice]);
  });

  it('says so when a search matches nothing', () => {
    const none = renderToStaticMarkup(<VoiceSelect voices={[]} value="" onChange={() => undefined} />);
    expect(textOf(none)).toContain(en('media.voice.noMatch'));
  });

  it('opens on the empty state and is translated', () => {
    expect(textOf(html)).toContain(en('media.voice.emptyTitle'));
    const zhHtml = renderZh(
      <VoiceTab capability={capability} onSpent={() => undefined} handoff={null} onHandoff={() => undefined} />,
    );
    expect(textOf(zhHtml)).toContain('音色');
    expect(zhHtml).toContain('<optgroup label="中文');
  });
});

describe('the page shell', () => {
  it('titles the page with the Studio name and lists the five sections', () => {
    const html = renderToStaticMarkup(<MediaStudio />);
    expect(textOf(html)).toContain(en('media.page.title'));
    expect(html).toContain('role="tablist"');
    for (const label of ['Image', 'Video', 'Voice', 'Search', 'My assets']) {
      expect(textOf(html)).toContain(label);
    }
    expect(html.match(/role="tab"/g)).toHaveLength(5);
  });

  it('folds the sections into a select on a phone, and shows the tabs from 640 px up', () => {
    const html = renderToStaticMarkup(<MediaStudio />);
    expect(html).toContain('class="hidden sm:block"');
    expect(html).toContain('class="sm:hidden"');
    expect(html).toContain(`aria-label="${en('media.tabs.choose')}"`);
  });

  it('shows a loading state until the capabilities arrive, and requests nothing while rendering', () => {
    const html = renderToStaticMarkup(<MediaStudio />);
    expect(html).toContain('role="status"');
    expect(textOf(html)).toContain(en('media.page.loading'));
    expect(textOf(html)).not.toContain(en('media.image.emptyTitle'));
  });

  it('is titled in Chinese', () => {
    expect(textOf(renderZh(<MediaStudio />))).toContain('创作室');
  });

  it('lists my assets and my jobs in two sections with their own filters', () => {
    const html = renderToStaticMarkup(<LibraryTab refreshKey={0} onHandoff={() => undefined} />);
    expect(textOf(html)).toContain(en('media.library.assetsTitle'));
    expect(textOf(html)).toContain(en('media.library.jobsTitle'));
    expect(html.match(/role="tablist"/g)).toHaveLength(1);
    expect(textOf(html)).toContain(en('media.library.statusLabel'));
  });
});
