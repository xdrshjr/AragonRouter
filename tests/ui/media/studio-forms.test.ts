/**
 * The Studio's form rules: what each form may submit, the video model/profile table evaluated
 * for one form state (AC-3), how a library asset fills a reference or a frame (AC-28), and the
 * request body each form turns into.
 */

import { describe, expect, it } from 'vitest';
import {
  DURATION_PRESETS,
  REFERENCE_UPLOAD_MAX_BYTES,
  SEARCH_FILTER_GROUPS,
  applyFrameHandoff,
  applyImageReference,
  applyJobSettings,
  buildImageRequest,
  buildSearchRequest,
  buildSpeechRequest,
  buildVideoRequest,
  checkUploadFile,
  clampImageCount,
  filterOptions,
  initialImageForm,
  initialSpeechForm,
  initialVideoForm,
  isAcceptableReference,
  reconcileVideoForm,
  resolveVideoConstraints,
  speechQuotaUnits,
  validateImageForm,
  validateSearchQuery,
  validateSpeechForm,
  validateVideoForm,
  type VideoForm,
} from '@/components/console/media/studio-forms';
import {
  readImageLimits,
  readSearchLimits,
  readSpeechLimits,
  readVideoLimits,
} from '@/components/console/media/studio-limits';
import { capabilityFixture, jobFixture } from './support/fixtures';

const ASSET_URL = '/api/v1/media/assets/0b8f1c6e-6d2a-4f6e-9a3a-1d9d1b5f4a11';

const imageLimits = readImageLimits(capabilityFixture('ai_image').limits);
const videoLimits = readVideoLimits(capabilityFixture('ai_video').limits);
const speechLimits = readSpeechLimits(capabilityFixture('tts').limits);

function customVideoLimits(customProfile: 'text_only' | 'first_frame' | 'seedance_2') {
  const capability = capabilityFixture('ai_video', {
    providers: [
      {
        preset: 'ark-seedance',
        params: {
          defaultModel: 'custom',
          customModel: 'doubao-seedance-custom-1',
          customProfile,
        },
      },
    ],
  });
  return readVideoLimits(capability.limits);
}

describe('limits readers', () => {
  it('reads the real image limits and picks the declared default size', () => {
    expect(imageLimits.sizes.length).toBeGreaterThan(0);
    expect(imageLimits.sizes).toContain(imageLimits.defaultSize);
    expect(imageLimits.maxCount).toBe(4);
    expect(imageLimits.maxReferenceImages).toBe(1);
  });

  it('survives a server that sent nothing: complete views with safe defaults', () => {
    expect(readImageLimits({})).toMatchObject({ sizes: [], defaultSize: null, maxCount: 4 });
    expect(readVideoLimits({}).models).toEqual([]);
    expect(readVideoLimits({}).durationMin).toBe(4);
    expect(readSpeechLimits({})).toMatchObject({ voices: [], defaultVoice: null, speedMin: 0.5 });
    expect(readSearchLimits({}).orientations).toEqual([]);
  });

  it('ignores a malformed model or voice entry instead of failing the whole form', () => {
    const limits = readVideoLimits({ models: [null, 7, { label: 'no id' }, { id: 'ok', modes: ['keyframe', 'bogus'] }] });
    expect(limits.models).toHaveLength(1);
    expect(limits.models[0]?.modes).toEqual(['keyframe']);
    expect(readSpeechLimits({ voices: ['x', { id: 'v1' }] }).voices).toEqual([
      { id: 'v1', label: 'v1', category: '', language: '' },
    ]);
  });
});

describe('reference values', () => {
  it('accepts an empty value, an own asset path, an http link and an inline image', () => {
    expect(isAcceptableReference('')).toBe(true);
    expect(isAcceptableReference(ASSET_URL)).toBe(true);
    expect(isAcceptableReference('https://example.com/a.png')).toBe(true);
    expect(isAcceptableReference('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
  });

  it('refuses anything else, so a typo never reaches a paid request', () => {
    for (const value of [
      'javascript:alert(1)',
      'ftp://example.com/a.png',
      '/api/v1/media/assets/../../etc/passwd',
      '/somewhere/else.png',
      'data:text/html;base64,PHNjcmlwdD4=',
      'not a url',
    ]) {
      expect(isAcceptableReference(value), value).toBe(false);
    }
  });

  it('allows a file only when it is a small JPEG, PNG or WebP', () => {
    expect(checkUploadFile({ size: 1000, type: 'image/png' })).toBeNull();
    expect(checkUploadFile({ size: 1000, type: 'image/gif' })).toBe('unsupported');
    expect(checkUploadFile({ size: REFERENCE_UPLOAD_MAX_BYTES + 1, type: 'image/webp' })).toBe(
      'tooLarge',
    );
  });
});

describe('the image form', () => {
  it('starts on the limits own defaults', () => {
    const form = initialImageForm(imageLimits);
    expect(form).toMatchObject({ prompt: '', count: 1, referenceImage: '' });
    expect(form.size).toBe(imageLimits.defaultSize);
    expect(form.watermark).toBe(imageLimits.watermarkDefault);
  });

  it('needs a prompt of at most the limit and a usable reference', () => {
    const base = initialImageForm(imageLimits);
    expect(validateImageForm(base, imageLimits)).toEqual({ prompt: 'promptRequired' });
    expect(validateImageForm({ ...base, prompt: '   ' }, imageLimits).prompt).toBe('promptRequired');
    const tooLong = 'x'.repeat(imageLimits.promptMaxChars + 1);
    expect(validateImageForm({ ...base, prompt: tooLong }, imageLimits).prompt).toBe('promptTooLong');
    expect(validateImageForm({ ...base, prompt: 'ok', referenceImage: 'nope' }, imageLimits)).toEqual({
      referenceImage: 'referenceInvalid',
    });
    expect(validateImageForm({ ...base, prompt: 'ok' }, imageLimits)).toEqual({});
  });

  it('clamps the count into 1..max', () => {
    expect(clampImageCount(0, imageLimits)).toBe(1);
    expect(clampImageCount(9, imageLimits)).toBe(4);
    expect(clampImageCount(2.7, imageLimits)).toBe(2);
    expect(clampImageCount(Number.NaN, imageLimits)).toBe(1);
  });

  it('sends only what is set: no blank size and no blank reference', () => {
    const base = { ...initialImageForm(imageLimits), prompt: '  a lake  ', size: '' };
    expect(buildImageRequest(base, imageLimits)).toEqual({
      prompt: 'a lake',
      count: 1,
      watermark: imageLimits.watermarkDefault,
    });
  });

  it('fills the reference with the asset URL as is ("use as reference image")', () => {
    const form = applyImageReference(initialImageForm(imageLimits), ASSET_URL);
    expect(form.referenceImage).toBe(ASSET_URL);
    expect(buildImageRequest({ ...form, prompt: 'again' }, imageLimits).referenceImage).toBe(ASSET_URL);
  });

  it('drops the reference when the capability takes none', () => {
    const none = readImageLimits({ ...capabilityFixture('ai_image').limits, maxReferenceImages: 0 });
    const form = { ...initialImageForm(none), prompt: 'x', referenceImage: ASSET_URL };
    expect(buildImageRequest(form, none).referenceImage).toBeUndefined();
  });
});

describe('the video model/profile table drives the form (AC-3)', () => {
  const [flagship, fast, mini] = videoLimits.models;

  it('lists the real table: three Seedance models with the documented capabilities', () => {
    expect(videoLimits.models.map((model) => model.id)).toEqual([
      'doubao-seedance-2-0-260128',
      'doubao-seedance-2-0-fast-260128',
      'doubao-seedance-2-0-mini-260615',
    ]);
    expect(flagship?.resolutions).toEqual(['480p', '720p', '1080p']);
    expect(fast?.resolutions).toEqual(['480p', '720p']);
    expect(mini?.resolutions).toEqual(['480p', '720p']);
  });

  it('allows every mode, the last frame and up to four references on a full model', () => {
    const constraints = resolveVideoConstraints(flagship, 'description');
    expect(constraints.modes.every((option) => option.available)).toBe(true);
    expect(constraints.canUseLastFrame).toBe(true);
    expect(constraints.maxReferences).toBe(4);
    expect(constraints.resolutions).toEqual(['480p', '720p', '1080p']);
    expect(constraints.canFixCamera).toBe(false);
  });

  it('greys the modes a text-only custom model lacks and says why', () => {
    const limits = customVideoLimits('text_only');
    const custom = limits.models.find((model) => model.id === 'doubao-seedance-custom-1');
    const constraints = resolveVideoConstraints(custom, 'description');
    const byMode = Object.fromEntries(constraints.modes.map((option) => [option.mode, option]));
    expect(byMode.description).toMatchObject({ available: true, reason: null });
    expect(byMode.keyframe).toMatchObject({ available: false, reason: 'modelLacksMode' });
    expect(byMode.reference).toMatchObject({ available: false, reason: 'modelLacksMode' });
    expect(constraints.canUseLastFrame).toBe(false);
    expect(constraints.maxReferences).toBe(0);
    expect(constraints.resolutions).toEqual(['720p']);
  });

  it('lets a first-frame custom model animate from a frame but not use a last frame', () => {
    const limits = customVideoLimits('first_frame');
    const custom = limits.models.find((model) => model.id === 'doubao-seedance-custom-1');
    const constraints = resolveVideoConstraints(custom, 'keyframe');
    expect(constraints.modes.find((option) => option.mode === 'keyframe')?.available).toBe(true);
    expect(constraints.modes.find((option) => option.mode === 'reference')?.available).toBe(false);
    expect(constraints.canUseLastFrame).toBe(false);
    expect(constraints.isAspectFollowingFrame).toBe(true);
  });

  it('keeps the aspect ratio editable outside the frame mode', () => {
    expect(resolveVideoConstraints(flagship, 'description').isAspectFollowingFrame).toBe(false);
    expect(resolveVideoConstraints(flagship, 'reference').isAspectFollowingFrame).toBe(false);
  });

  it('treats an unknown model as one that supports nothing', () => {
    const constraints = resolveVideoConstraints(undefined, 'description');
    expect(constraints.modes.every((option) => !option.available)).toBe(true);
    expect(constraints.resolutions).toEqual([]);
  });

  it('starts on the first model, its preferred resolution and the default duration', () => {
    const form = initialVideoForm(videoLimits);
    expect(form).toMatchObject({
      model: flagship?.id,
      mode: 'description',
      resolution: '720p',
      aspectRatio: '16:9',
      duration: videoLimits.durationDefault,
    });
  });

  it('pulls a form back inside the table when the model changes', () => {
    const wide: VideoForm = {
      ...initialVideoForm(videoLimits),
      resolution: '1080p',
      mode: 'reference',
      references: ['a', 'b', 'c', 'd'],
      lastFrame: ASSET_URL,
    };
    const onFast = reconcileVideoForm({ ...wide, model: fast?.id ?? '' }, videoLimits);
    expect(onFast.resolution).toBe('720p');
    expect(onFast.mode).toBe('reference');

    const limits = customVideoLimits('text_only');
    const onCustom = reconcileVideoForm(
      { ...wide, model: 'doubao-seedance-custom-1' },
      limits,
    );
    expect(onCustom.mode).toBe('description');
    expect(onCustom.lastFrame).toBe('');
    expect(onCustom.references).toEqual([]);
    expect(onCustom.resolution).toBe('720p');
  });

  it('clamps a duration the table does not allow', () => {
    const form = reconcileVideoForm({ ...initialVideoForm(videoLimits), duration: 99 }, videoLimits);
    expect(form.duration).toBe(videoLimits.durationMax);
  });

  it('validates the fields of the chosen mode only', () => {
    const base = { ...initialVideoForm(videoLimits), prompt: 'a fox' };
    expect(validateVideoForm(base, videoLimits)).toEqual({});
    expect(validateVideoForm({ ...base, prompt: '' }, videoLimits)).toEqual({ prompt: 'promptRequired' });

    const keyframe: VideoForm = { ...base, mode: 'keyframe' };
    expect(validateVideoForm(keyframe, videoLimits)).toEqual({ firstFrame: 'firstFrameRequired' });
    expect(validateVideoForm({ ...keyframe, firstFrame: ASSET_URL }, videoLimits)).toEqual({});
    expect(validateVideoForm({ ...keyframe, firstFrame: 'nope' }, videoLimits).firstFrame).toBe('frameInvalid');
    expect(
      validateVideoForm({ ...keyframe, firstFrame: ASSET_URL, lastFrame: 'nope' }, videoLimits).lastFrame,
    ).toBe('frameInvalid');

    const reference: VideoForm = { ...base, mode: 'reference' };
    expect(validateVideoForm(reference, videoLimits).references).toBe('referencesRequired');
    expect(
      validateVideoForm({ ...reference, references: ['a', 'b', 'c', 'd', 'e'].map(() => ASSET_URL) }, videoLimits)
        .references,
    ).toBe('referencesTooMany');
    expect(validateVideoForm({ ...reference, references: [ASSET_URL] }, videoLimits)).toEqual({});
  });

  it('refuses a mode the selected model lacks', () => {
    const limits = customVideoLimits('text_only');
    const form: VideoForm = {
      ...initialVideoForm(limits),
      model: 'doubao-seedance-custom-1',
      mode: 'keyframe',
      prompt: 'x',
      firstFrame: ASSET_URL,
    };
    expect(validateVideoForm(form, limits)).toEqual({ mode: 'modeUnsupported' });
  });

  it('builds a text-only request without any frame or reference', () => {
    const form: VideoForm = {
      ...initialVideoForm(videoLimits),
      prompt: ' a fox ',
      firstFrame: ASSET_URL,
      references: [ASSET_URL],
    };
    const request = buildVideoRequest(form, videoLimits);
    expect(request).toMatchObject({ prompt: 'a fox', mode: 'description', resolution: '720p' });
    expect(request.firstFrameUrl).toBeUndefined();
    expect(request.lastFrameUrl).toBeUndefined();
    expect(request.referenceImageUrls).toBeUndefined();
  });

  it('builds the frame request, with the last frame only when the model can use it', () => {
    const form: VideoForm = {
      ...initialVideoForm(videoLimits),
      prompt: 'x',
      mode: 'keyframe',
      firstFrame: ASSET_URL,
      lastFrame: 'https://example.com/end.png',
    };
    expect(buildVideoRequest(form, videoLimits)).toMatchObject({
      mode: 'keyframe',
      firstFrameUrl: ASSET_URL,
      lastFrameUrl: 'https://example.com/end.png',
    });
    const limits = customVideoLimits('first_frame');
    const onCustom = buildVideoRequest({ ...form, model: 'doubao-seedance-custom-1' }, limits);
    expect(onCustom.firstFrameUrl).toBe(ASSET_URL);
    expect(onCustom.lastFrameUrl).toBeUndefined();
  });

  it('builds the reference request from the non-blank entries', () => {
    const form: VideoForm = {
      ...initialVideoForm(videoLimits),
      prompt: 'x',
      mode: 'reference',
      references: [ASSET_URL, '  ', 'https://example.com/b.png'],
    };
    expect(buildVideoRequest(form, videoLimits).referenceImageUrls).toEqual([
      ASSET_URL,
      'https://example.com/b.png',
    ]);
  });

  it('never sends camera_fixed for a model that cannot honour it', () => {
    const form: VideoForm = { ...initialVideoForm(videoLimits), prompt: 'x', cameraFixed: true };
    expect(buildVideoRequest(form, videoLimits).cameraFixed).toBeUndefined();
  });
});

describe('"use as first / last frame"', () => {
  it('switches to the frame mode and puts the asset URL into the frame', () => {
    const base = initialVideoForm(videoLimits);
    const first = applyFrameHandoff(base, 'firstFrame', ASSET_URL, videoLimits);
    expect(first).toMatchObject({ applied: true });
    if (first.applied) {
      expect(first.form.mode).toBe('keyframe');
      expect(first.form.firstFrame).toBe(ASSET_URL);
      expect(first.form.lastFrame).toBe('');
    }
    const last = applyFrameHandoff(base, 'lastFrame', ASSET_URL, videoLimits);
    expect(last.applied && last.form.lastFrame).toBe(ASSET_URL);
  });

  it('refuses, with the reason, when the model cannot do it', () => {
    const textOnly = customVideoLimits('text_only');
    const base = { ...initialVideoForm(textOnly), model: 'doubao-seedance-custom-1' };
    expect(applyFrameHandoff(base, 'firstFrame', ASSET_URL, textOnly)).toEqual({
      applied: false,
      reason: 'modeUnsupported',
    });
    const firstFrameOnly = customVideoLimits('first_frame');
    const onFirstFrame = { ...initialVideoForm(firstFrameOnly), model: 'doubao-seedance-custom-1' };
    expect(applyFrameHandoff(onFirstFrame, 'lastFrame', ASSET_URL, firstFrameOnly)).toEqual({
      applied: false,
      reason: 'lastFrameUnsupported',
    });
  });

  it('refills the form from a finished job ("use these settings")', () => {
    const job = jobFixture({
      status: 'failed',
      params: { prompt: 'a heron', promptChars: 7, duration: 8, resolution: '480p', aspectRatio: '9:16', mode: 'keyframe' },
    });
    const form = applyJobSettings(initialVideoForm(videoLimits), job, videoLimits);
    expect(form).toMatchObject({
      prompt: 'a heron',
      duration: 8,
      resolution: '480p',
      aspectRatio: '9:16',
      mode: 'keyframe',
    });
  });
});

describe('the voice form', () => {
  it('starts on the default voice and speed', () => {
    const form = initialSpeechForm(speechLimits);
    expect(form.voice).toBe(speechLimits.defaultVoice);
    expect(form.speed).toBe(1);
    expect(speechLimits.voices.length).toBeGreaterThan(10);
  });

  it('charges one unit per started thousand characters, and nothing for an empty text', () => {
    expect(speechQuotaUnits('')).toBe(0);
    expect(speechQuotaUnits('   ')).toBe(0);
    expect(speechQuotaUnits('a')).toBe(1);
    expect(speechQuotaUnits('a'.repeat(1000))).toBe(1);
    expect(speechQuotaUnits('a'.repeat(1001))).toBe(2);
  });

  it('needs text, within the limit', () => {
    const form = initialSpeechForm(speechLimits);
    expect(validateSpeechForm(form, speechLimits)).toEqual({ text: 'textRequired' });
    expect(validateSpeechForm({ ...form, text: 'hello' }, speechLimits)).toEqual({});
    const long = 'x'.repeat(speechLimits.maxChars + 1);
    expect(validateSpeechForm({ ...form, text: long }, speechLimits)).toEqual({ text: 'textTooLong' });
  });

  it('asks for a stored clip, clamps the speed and omits a blank voice', () => {
    const form = { text: 'hi', voice: '', speed: 9 };
    expect(buildSpeechRequest(form, speechLimits)).toEqual({
      text: 'hi',
      speed: speechLimits.speedMax,
      response: 'url',
    });
    expect(buildSpeechRequest({ ...form, voice: 'v1', speed: 0.1 }, speechLimits)).toMatchObject({
      voice: 'v1',
      speed: speechLimits.speedMin,
      response: 'url',
    });
  });
});

describe('search forms', () => {
  const imageSearch = readSearchLimits(capabilityFixture('image_search').limits);
  const videoSearch = readSearchLimits(capabilityFixture('video_search').limits);
  const audioSearch = readSearchLimits(capabilityFixture('audio_search').limits);

  it('offers each kind the filter groups of its own limits', () => {
    expect(SEARCH_FILTER_GROUPS.images).toEqual(['orientation', 'color', 'orderBy']);
    expect(SEARCH_FILTER_GROUPS.videos).toEqual(['orientation']);
    expect(SEARCH_FILTER_GROUPS.sounds).toEqual(['audioType', 'sort', 'duration']);
    expect(filterOptions('color', imageSearch)).toContain('teal');
    expect(filterOptions('orientation', videoSearch)).toEqual(['landscape', 'portrait', 'mixed']);
    expect(filterOptions('audioType', audioSearch)).toContain('sound-effect');
    expect(filterOptions('duration', audioSearch)).toEqual([...DURATION_PRESETS]);
    expect(filterOptions('color', videoSearch)).toEqual([]);
  });

  it('requires a query of at most 200 characters', () => {
    expect(validateSearchQuery('')).toBe('queryRequired');
    expect(validateSearchQuery('   ')).toBe('queryRequired');
    expect(validateSearchQuery('x'.repeat(201))).toBe('queryTooLong');
    expect(validateSearchQuery('mountain')).toBeNull();
  });

  it('sends only the filters the kind offers and the limits list', () => {
    const request = buildSearchRequest({
      kind: 'images',
      query: ' lake ',
      filters: { orientation: 'landscape', color: 'teal', sort: 'score', audioType: 'music' },
      cursor: null,
      limits: imageSearch,
    });
    expect(request).toEqual({
      query: 'lake',
      perPage: imageSearch.perPageDefault,
      orientation: 'landscape',
      color: 'teal',
    });
  });

  it('drops a filter value the limits do not list', () => {
    const request = buildSearchRequest({
      kind: 'images',
      query: 'x',
      filters: { color: 'chartreuse' },
      cursor: null,
      limits: imageSearch,
    });
    expect(request.color).toBeUndefined();
  });

  it('maps a length preset to a duration range and carries the cursor', () => {
    const request = buildSearchRequest({
      kind: 'sounds',
      query: 'rain',
      filters: { duration: 'to60', sort: 'duration_asc' },
      cursor: 'cursor-2',
      limits: audioSearch,
    });
    expect(request).toMatchObject({
      cursor: 'cursor-2',
      minDurationSeconds: 10,
      maxDurationSeconds: 60,
      sort: 'duration_asc',
    });
    const open = buildSearchRequest({
      kind: 'sounds',
      query: 'rain',
      filters: { duration: 'over300' },
      cursor: null,
      limits: audioSearch,
    });
    expect(open.minDurationSeconds).toBe(300);
    expect(open.maxDurationSeconds).toBeUndefined();
  });
});
