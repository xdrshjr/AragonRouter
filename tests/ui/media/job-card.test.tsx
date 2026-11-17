/**
 * The video job card (AC-28 Studio part, AC-17): the phase bar queued -> generating ->
 * downloading -> done, the elapsed time, a polite live status, the cancel flow that states the
 * upstream keeps running, inline playback, and an actionable sentence for every failure code.
 */

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  JobCardView,
  JobPhaseBar,
  buildCancelDialogCopy,
  nameOfJob,
} from '@/components/console/media/JobCard';
import { en, renderZh, zh } from '../support/i18n';
import { attrOf, buttonsWithText, openTags, textOf } from './support/html';
import { NOW, assetFixture, jobFixture } from './support/fixtures';

function card(job = jobFixture(), extra: Partial<Parameters<typeof JobCardView>[0]> = {}): string {
  return renderToStaticMarkup(
    <JobCardView job={job} now={NOW} actions={{}} onCancel={() => undefined} {...extra} />,
  );
}

function stepStates(html: string): string[] {
  return [...html.matchAll(/data-state="(\w+)"/g)].map((match) => match[1] ?? '');
}

describe('the phase bar', () => {
  it('names the four steps in order', () => {
    const text = textOf(renderToStaticMarkup(<JobPhaseBar job={jobFixture()} />));
    const positions = ['Queued', 'Generating', 'Saving', 'Done'].map((label) => text.indexOf(label));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('marks the step in progress with aria-current, not only with colour', () => {
    const html = renderToStaticMarkup(<JobPhaseBar job={jobFixture({ phase: 'generating' })} />);
    expect(stepStates(html)).toEqual(['done', 'current', 'pending', 'pending']);
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
  });

  it('walks queued -> generating -> downloading -> done', () => {
    const states = (job: ReturnType<typeof jobFixture>) =>
      stepStates(renderToStaticMarkup(<JobPhaseBar job={job} />));
    expect(states(jobFixture({ status: 'queued', phase: 'queued' }))).toEqual([
      'current', 'pending', 'pending', 'pending',
    ]);
    expect(states(jobFixture({ status: 'running', phase: 'downloading' }))).toEqual([
      'done', 'done', 'current', 'pending',
    ]);
    expect(states(jobFixture({ status: 'succeeded', phase: 'ready' }))).toEqual([
      'done', 'done', 'done', 'done',
    ]);
  });

  it('marks where a failed job stopped', () => {
    const html = renderToStaticMarkup(
      <JobPhaseBar job={jobFixture({ status: 'failed', phase: 'downloading' })} />,
    );
    expect(stepStates(html)).toEqual(['done', 'done', 'stopped', 'pending']);
    expect(html).not.toContain('aria-current');
  });

  it('only pulses when motion is allowed', () => {
    const html = renderToStaticMarkup(<JobPhaseBar job={jobFixture({ phase: 'generating' })} />);
    expect(html).toContain('motion-safe:animate-pulse');
    expect(html).not.toMatch(/(^|\s)animate-pulse/);
  });
});

describe('the card of a live job', () => {
  it('shows the status, the elapsed time, the prompt and the settings', () => {
    const html = card();
    expect(textOf(html)).toContain('Running');
    expect(textOf(html)).toContain('Elapsed 0:12');
    expect(textOf(html)).toContain('A fox runs through snow');
    expect(textOf(html)).toContain('5 s, 720p, 16:9');
  });

  it('announces status changes in a polite live region', () => {
    const html = card();
    expect(html).toMatch(/<p aria-live="polite" class="sr-only">Video job: Running<\/p>/);
  });

  it('offers cancel while the job is active, and not once it is over', () => {
    expect(buttonsWithText(card(), 'Cancel job')).toHaveLength(1);
    for (const status of ['succeeded', 'failed', 'expired', 'cancelled'] as const) {
      expect(buttonsWithText(card(jobFixture({ status })), 'Cancel job'), status).toHaveLength(0);
    }
  });

  it('shows a manual refresh when polling gave up', () => {
    const html = card(jobFixture(), { hasGivenUp: true, onRetryPoll: () => undefined });
    expect(textOf(html)).toContain(en('media.job.pollFailed'));
    expect(buttonsWithText(html, 'Refresh')).toHaveLength(1);
    expect(textOf(card())).not.toContain(en('media.job.pollFailed'));
  });

  it('stops the clock at the finish time', () => {
    const html = card(jobFixture({ status: 'succeeded', phase: 'ready', finishedAt: NOW - 2_000 }));
    expect(textOf(html)).toContain('Elapsed 0:10');
  });

  it('is translated', () => {
    const html = renderZh(<JobCardView job={jobFixture()} now={NOW} actions={{}} onCancel={() => undefined} />);
    expect(textOf(html)).toContain('运行中');
    expect(textOf(html)).toContain('已耗时 0:12');
    expect(textOf(html)).toContain('取消任务');
  });
});

describe('the cancel confirmation', () => {
  it('states that the upstream task keeps running and keeps billing (spec 3.5)', () => {
    const copy = buildCancelDialogCopy(en, 'a calm lake at sunrise');
    expect(copy.title).toBe('Cancel the video "a calm lake at sunrise"?');
    expect(copy.description).toMatch(/not cancelled/i);
    expect(copy.description).toMatch(/keeps running/i);
    expect(copy.description).toMatch(/still billed/i);
    expect(copy.description).toMatch(/not refunded/i);
    expect(copy.cancelLabel).toBe(en('media.job.cancelKeep'));
  });

  it('says the same in Chinese', () => {
    const copy = buildCancelDialogCopy(zh, '清晨的湖面');
    expect(copy.title).toBe('取消视频任务「清晨的湖面」？');
    expect(copy.description).toMatch(/不会被取消/);
    expect(copy.description).toMatch(/继续运行/);
    expect(copy.description).toMatch(/计费/);
  });
});

describe('the name a cancel confirmation gives a job', () => {
  const named = (prompt: string | undefined) =>
    nameOfJob({ id: 'abcdef0123456789', params: { prompt } });

  it('is the start of the prompt the member wrote', () => {
    expect(named('a calm lake at sunrise')).toBe('a calm lake at sunrise');
    expect(named('a  calm' + String.fromCharCode(10) + ' lake')).toBe('a calm lake');
  });

  it('cuts a long prompt, and never shows more than a short id without one', () => {
    expect(named('x'.repeat(80))).toBe(`${'x'.repeat(40)}...`);
    expect(named(undefined)).toBe('abcdef01');
    expect(named('   ')).toBe('abcdef01');
  });
});

describe('a finished job', () => {
  const done = jobFixture({
    status: 'succeeded',
    phase: 'ready',
    finishedAt: NOW - 1_000,
    asset: assetFixture({
      id: 'video-1',
      kind: 'video',
      mime: 'video/mp4',
      url: '/api/v1/media/assets/video-1',
      title: null,
    }),
  });

  it('plays the video inline from the same-origin asset URL', () => {
    const html = card(done);
    const video = openTags(html, 'video')[0] ?? '';
    expect(attrOf(video, 'src')).toBe('/api/v1/media/assets/video-1');
    expect(attrOf(video, 'controls')).not.toBeNull();
    expect(html).not.toMatch(/src="https?:\/\//);
  });

  it('offers a download through the asset URL with the download attribute', () => {
    const html = card(done);
    const link = openTags(html, 'a').find((tag) => attrOf(tag, 'download') !== null) ?? '';
    expect(attrOf(link, 'href')).toBe('/api/v1/media/assets/video-1');
    expect(attrOf(link, 'download')).toMatch(/\.mp4$/);
  });

  it('shows no player for a job whose asset is gone', () => {
    expect(card(jobFixture({ status: 'succeeded', phase: 'ready', asset: null }))).not.toContain('<video');
  });
});

describe('why a job ended (the six task-level codes)', () => {
  const failed = (code: string) =>
    jobFixture({
      status: 'failed',
      phase: 'generating',
      error: { code: code as 'submission_unknown', message: 'raw upstream text that must not be shown' },
    });

  it('gives each code its sentence and never echoes the server message', () => {
    for (const code of [
      'submission_unknown',
      'upstream_generation_failed',
      'upstream_task_expired',
      'local_deadline_exceeded',
      'asset_download_failed',
      'invalid_provider_response',
    ]) {
      const html = card(failed(code), { onReuse: () => undefined });
      expect(html, code).toContain('role="alert"');
      expect(html, code).not.toContain('raw upstream text');
      expect(textOf(html), code).not.toContain(en('media.error.generic'));
    }
  });

  it('tells the member to check before retrying an unknown submission, and to submit again after a timeout', () => {
    expect(textOf(card(failed('submission_unknown')))).toContain('before submitting again');
    expect(textOf(card(failed('upstream_task_expired')))).toContain('submit it again');
    expect(textOf(card(failed('local_deadline_exceeded')))).toContain('timed out');
  });

  it('offers to reuse the settings of a failed job', () => {
    const html = card(failed('upstream_generation_failed'), { onReuse: () => undefined });
    expect(buttonsWithText(html, 'Use these settings')).toHaveLength(1);
    expect(buttonsWithText(card(failed('upstream_generation_failed')), 'Use these settings')).toHaveLength(0);
  });

  it('explains a timed-out job and a cancelled one without an error code', () => {
    expect(textOf(card(jobFixture({ status: 'expired', phase: null })))).toContain(en('media.job.expiredNote'));
    expect(textOf(card(jobFixture({ status: 'cancelled', phase: 'generating' })))).toContain(
      'may still finish in the background',
    );
  });

  it('writes the sentences in Chinese', () => {
    const html = renderZh(
      <JobCardView job={failed('upstream_task_expired')} now={NOW} actions={{}} />,
    );
    expect(textOf(html)).toContain('重新提交');
  });
});
