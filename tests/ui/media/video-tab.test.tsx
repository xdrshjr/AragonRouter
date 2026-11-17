/**
 * AC-3 (UI part): the video model/profile table drives the form. What the form offers - the
 * modes, the resolutions, the last frame, the reference count - is read off the selected model,
 * and an option the model lacks is greyed with its reason printed on it.
 *
 * AC-28 (Studio part): "use as first / last frame" fills the form with the asset's own URL.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VideoFormFields } from '@/components/console/media/VideoFormFields';
import { VideoTab } from '@/components/console/media/VideoTab';
import {
  initialVideoForm,
  type VideoForm,
} from '@/components/console/media/studio-forms';
import { readVideoLimits } from '@/components/console/media/studio-limits';
import { en, renderZh } from '../support/i18n';
import { attrOf, openTags, radiosByValue, radiosOf, textOf } from './support/html';
import { capabilityFixture } from './support/fixtures';

const ASSET_URL = '/api/v1/media/assets/0b8f1c6e-6d2a-4f6e-9a3a-1d9d1b5f4a11';
const CUSTOM_ID = 'doubao-seedance-custom-1';
const MODES = ['description', 'keyframe', 'reference'];

const full = capabilityFixture('ai_video');
const fullLimits = readVideoLimits(full.limits);

function customCapability(profile: 'text_only' | 'first_frame' | 'seedance_2') {
  return capabilityFixture('ai_video', {
    providers: [
      {
        preset: 'ark-seedance',
        params: { defaultModel: 'custom', customModel: CUSTOM_ID, customProfile: profile },
      },
    ],
  });
}

function renderFields(form: VideoForm, limits = fullLimits): string {
  return renderToStaticMarkup(
    <VideoFormFields
      form={form}
      limits={limits}
      issues={{}}
      disabled={false}
      onChange={() => undefined}
    />,
  );
}

function renderTab(
  capability = full,
  handoff: { nonce: number; target: 'imageReference' | 'firstFrame' | 'lastFrame'; url: string } | null = null,
): string {
  return renderToStaticMarkup(
    <VideoTab capability={capability} onSpent={() => undefined} handoff={handoff} onHandoff={() => undefined} />,
  );
}

describe('the model select and the mode cards', () => {
  it('lists the models of the table, by their own labels', () => {
    const html = renderFields(initialVideoForm(fullLimits));
    for (const model of fullLimits.models) {
      expect(html).toContain(`value="${model.id}"`);
      expect(html).toContain(model.label);
    }
  });

  it('offers all three modes on a full model', () => {
    const modes = radiosByValue(renderFields(initialVideoForm(fullLimits)), MODES);
    expect(Object.keys(modes).sort()).toEqual([...MODES].sort());
    for (const mode of MODES) expect(modes[mode]?.disabled, mode).toBe(false);
    expect(modes.description?.checked).toBe(true);
  });

  it('greys the modes a text-only model lacks and prints the reason on the card', () => {
    const limits = readVideoLimits(customCapability('text_only').limits);
    const form: VideoForm = { ...initialVideoForm(limits), model: CUSTOM_ID };
    const html = renderFields(form, limits);
    const modes = radiosByValue(html, MODES);
    expect(modes.description).toMatchObject({ disabled: false, checked: true });
    expect(modes.keyframe?.disabled).toBe(true);
    expect(modes.reference?.disabled).toBe(true);
    expect(textOf(html)).toContain(en('media.video.modeBlockedModel'));
  });

  it('explains a reference mode the model cannot take images for', () => {
    const limits = readVideoLimits({
      models: [
        {
          id: 'no-refs',
          label: 'No refs',
          modes: ['description', 'keyframe', 'reference'],
          resolutions: ['720p'],
          maxRefImages: 0,
          supportsLastFrame: false,
          supportsCameraFixed: false,
        },
      ],
    });
    const html = renderFields(initialVideoForm(limits), limits);
    expect(radiosByValue(html, MODES).reference?.disabled).toBe(true);
    expect(textOf(html)).toContain(en('media.video.modeBlockedReferences'));
  });

  it('says the same things in Chinese', () => {
    const limits = readVideoLimits(customCapability('text_only').limits);
    const html = renderZh(
      <VideoFormFields
        form={{ ...initialVideoForm(limits), model: CUSTOM_ID }}
        limits={limits}
        issues={{}}
        disabled={false}
        onChange={() => undefined}
      />,
    );
    expect(textOf(html)).toContain('所选模型不支持此模式');
  });
});

describe('resolutions, aspect ratio and cost follow the model', () => {
  it('offers the resolutions of the selected model only', () => {
    const [flagship, fast] = fullLimits.models;
    const onFlagship = radiosByValue(renderFields(initialVideoForm(fullLimits)), [
      '480p',
      '720p',
      '1080p',
    ]);
    expect(Object.keys(onFlagship).sort()).toEqual(['1080p', '480p', '720p']);

    const form: VideoForm = { ...initialVideoForm(fullLimits), model: fast?.id ?? '' };
    const onFast = radiosByValue(renderFields(form), ['480p', '720p', '1080p']);
    expect(Object.keys(onFast).sort()).toEqual(['480p', '720p']);
    expect(flagship?.resolutions).toContain('1080p');
  });

  it('marks the preferred resolution as chosen', () => {
    const resolutions = radiosByValue(renderFields(initialVideoForm(fullLimits)), ['480p', '720p', '1080p']);
    expect(resolutions['720p']?.checked).toBe(true);
    expect(resolutions['480p']?.checked).toBe(false);
  });

  it('shows the aspect ratios from the limits, and no camera switch for a model without it', () => {
    const html = renderFields(initialVideoForm(fullLimits));
    for (const ratio of fullLimits.aspectRatios) expect(radiosOf(html).map((r) => r.value)).toContain(ratio);
    expect(html).not.toContain(en('media.video.cameraFixedLabel'));
  });

  it('shows a camera switch for a model that honours it', () => {
    const limits = readVideoLimits({
      ...full.limits,
      models: [{ ...fullLimits.models[0], supportsCameraFixed: true }],
    });
    expect(renderFields(initialVideoForm(limits), limits)).toContain(en('media.video.cameraFixedLabel'));
  });

  it('greys the aspect ratio and says the first frame decides it in the frame mode', () => {
    const form: VideoForm = { ...initialVideoForm(fullLimits), mode: 'keyframe' };
    const html = renderFields(form);
    expect(textOf(html)).toContain(en('media.video.aspectFollowsFrame'));
    expect(html).toMatch(/<fieldset disabled=""[^>]*>\s*<legend[^>]*>Aspect ratio<\/legend>/);
  });

  it('keeps the aspect ratio editable in the text mode', () => {
    const html = renderFields(initialVideoForm(fullLimits));
    expect(textOf(html)).not.toContain(en('media.video.aspectFollowsFrame'));
  });
});

describe('frames and references follow the model', () => {
  it('asks for the first frame and a last frame in the frame mode', () => {
    const form: VideoForm = { ...initialVideoForm(fullLimits), mode: 'keyframe' };
    const html = renderFields(form);
    expect(textOf(html)).toContain(en('media.video.firstFrameLabel'));
    expect(textOf(html)).toContain(en('media.video.lastFrameLabel'));
    expect(textOf(html)).toContain(en('media.video.lastFrameHint'));
    expect(textOf(html)).not.toContain(en('media.video.lastFrameBlocked'));
  });

  it('disables the last frame and says why when the model cannot use it', () => {
    const limits = readVideoLimits(customCapability('first_frame').limits);
    const form: VideoForm = { ...initialVideoForm(limits), model: CUSTOM_ID, mode: 'keyframe' };
    const html = renderFields(form, limits);
    expect(textOf(html)).toContain(en('media.video.lastFrameBlocked'));
    const inputs = openTags(html, 'input').filter((tag) => attrOf(tag, 'type') === null || attrOf(tag, 'type') === 'text');
    const disabled = inputs.filter((tag) => attrOf(tag, 'disabled') !== null);
    expect(disabled).toHaveLength(1);
  });

  it('counts the reference images against the model limit', () => {
    const form: VideoForm = {
      ...initialVideoForm(fullLimits),
      mode: 'reference',
      references: [ASSET_URL, 'https://example.com/b.png'],
    };
    const html = renderFields(form);
    expect(textOf(html)).toContain('2 of 4 images');
    expect(textOf(html)).toContain(en('media.video.referenceAdd'));
  });

  it('disables "add an image" at the limit', () => {
    const form: VideoForm = {
      ...initialVideoForm(fullLimits),
      mode: 'reference',
      references: [ASSET_URL, ASSET_URL, ASSET_URL, ASSET_URL],
    };
    const html = renderFields(form);
    const add = [...html.matchAll(/<button\b[^>]*>[\s\S]*?<\/button>/g)]
      .map((m) => m[0])
      .find((markup) => markup.includes(en('media.video.referenceAdd')));
    expect(add).toBeDefined();
    expect(attrOf(add ?? '', 'disabled')).not.toBeNull();
  });
});

describe('"use as first / last frame" fills the form with the asset URL (AC-28)', () => {
  it('puts a first-frame hand-off into the first-frame field and switches to the frame mode', () => {
    const html = renderTab(full, { nonce: 1, target: 'firstFrame', url: ASSET_URL });
    expect(radiosByValue(html, MODES).keyframe?.checked).toBe(true);
    const values = openTags(html, 'input').map((tag) => attrOf(tag, 'value'));
    expect(values).toContain(ASSET_URL);
    expect(html).toContain(`src="${ASSET_URL}"`);
  });

  it('puts a last-frame hand-off into the last-frame field', () => {
    const html = renderTab(full, { nonce: 2, target: 'lastFrame', url: ASSET_URL });
    expect(radiosByValue(html, MODES).keyframe?.checked).toBe(true);
    expect(openTags(html, 'input').map((tag) => attrOf(tag, 'value'))).toContain(ASSET_URL);
  });

  it('leaves the form alone for a hand-off that belongs to the image tab', () => {
    const html = renderTab(full, { nonce: 3, target: 'imageReference', url: ASSET_URL });
    expect(radiosByValue(html, MODES).description?.checked).toBe(true);
    expect(html).not.toContain(ASSET_URL);
  });

  it('does not apply a frame the selected model cannot use', () => {
    const textOnly = readVideoLimits(customCapability('text_only').limits).models.find(
      (model) => model.id === CUSTOM_ID,
    );
    const capability = { ...full, limits: { ...full.limits, models: [textOnly] } };
    const html = renderTab(capability, { nonce: 4, target: 'firstFrame', url: ASSET_URL });
    expect(radiosByValue(html, MODES).description?.checked).toBe(true);
    expect(html).not.toContain(ASSET_URL);
  });
});
