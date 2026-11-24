import { describe, expect, it } from 'vitest';
import {
  GUIDE_LOCALES,
  GUIDE_SHELLS,
  renderGuide,
  type GuideLocale,
} from '@/lib/agent/capability/guide';
import { CAPABILITY_HINTS } from '@/lib/agent/capability/catalog';
import type { ShellFlavor } from '@/lib/agent/capability/shell';
import { CAPABILITY_LIMITS } from '@/lib/agent/limits';
import { limitsFor } from '@/lib/media/limits';
import {
  CAPABILITY_IDS,
  type CapabilityId,
  type CapabilityKind,
  type QuotaUnit,
} from '@/lib/media/types';
import type { CapabilityClientDto } from '@/lib/media/view-types';

/** The call shape and quota unit of each capability (`CAPABILITY_REGISTRY`, spelled out here). */
const KIND: Record<CapabilityId, CapabilityKind> = {
  ai_image: 'generate',
  ai_video: 'async',
  tts: 'stream',
  image_search: 'search',
  video_search: 'search',
  audio_search: 'search',
};

const UNIT: Record<CapabilityId, QuotaUnit> = {
  ai_image: 'image',
  ai_video: 'video',
  tts: 'thousand_chars',
  image_search: 'search',
  video_search: 'search',
  audio_search: 'search',
};

/**
 * One capability as a client sees it. `limits` is the real block (`limitsFor`), because the guide
 * renders the caller's own enumerations and those are what fills the byte budget.
 */
function viewOf(id: CapabilityId): CapabilityClientDto {
  return {
    id,
    kind: KIND[id],
    label: { en: id, zh: id },
    enabled: true,
    available: true,
    unavailableReason: null,
    limits: limitsFor(id, []),
    quota: {
      unit: UNIT[id],
      dailyLimit: 100,
      used: 0,
      remaining: 100,
      resetsAt: 0,
    },
  };
}

function guideFor(id: CapabilityId, locale: GuideLocale, shell: ShellFlavor): string {
  return renderGuide({ view: viewOf(id), origin: 'https://gw.test', locale, shell });
}

/** Every combination the route can produce: 6 capabilities × 2 languages × 2 shells. */
const MATRIX: readonly { id: CapabilityId; locale: GuideLocale; shell: ShellFlavor }[] =
  CAPABILITY_IDS.flatMap((id) =>
    GUIDE_LOCALES.flatMap((locale) => GUIDE_SHELLS.map((shell) => ({ id, locale, shell }))),
  );

describe('the guide stays inside its byte budget for every combination (spec CG 4.7)', () => {
  it('covers 6 capabilities × 2 locales × 2 shells = 24 guides', () => {
    expect(MATRIX).toHaveLength(24);
    expect(CAPABILITY_IDS).toHaveLength(6);
  });

  it.each(MATRIX.map((entry) => [`${entry.id}/${entry.locale}/${entry.shell}`, entry] as const))(
    '%s fits guideMaxBytes and keeps every Limit line',
    (_label, entry) => {
      const text = guideFor(entry.id, entry.locale, entry.shell);
      // Over the budget the renderer drops `Limits:` first, so these two assertions are one rule:
      // the byte count and the completeness of the limit list must both hold, or a caller silently
      // loses the only machine-readable enumeration the API offers.
      expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(CAPABILITY_LIMITS.guideMaxBytes);
      expect(text).toContain('Limits:');
      for (const key of Object.keys(limitsFor(entry.id, []))) {
        expect(text, `${entry.id} lost the limit ${key}`).toContain(`- ${key}: `);
      }
    },
  );
});

describe('the example is one command the client can really run (spec CG 4.7)', () => {
  /** The `curl` example line of one guide (the only line that starts with the command). */
  function exampleOf(text: string): string {
    return text.split('\n').find((line) => line.startsWith('curl')) ?? '';
  }

  it.each(GUIDE_SHELLS)('teaches the %s form in the example line', (shell) => {
    for (const id of CAPABILITY_IDS) {
      const text = guideFor(id, 'en', shell);
      const example = exampleOf(text);
      expect(example, id).not.toBe('');
      if (shell === 'powershell') {
        // A bare PowerShell sends `curl` to Invoke-WebRequest, and a GBK console mangles the body.
        expect(example, id).toContain('curl.exe');
        expect(example, id).toContain("--data-binary '@body.json'");
        expect(example, id).not.toContain("-d '");
      } else {
        expect(example, id).toContain("-d '");
        expect(example, id).not.toContain('curl.exe');
        expect(example, id).not.toContain('--data-binary');
      }
    }
  });

  it('says what to do about a non-ASCII body in both shells', () => {
    expect(guideFor('ai_video', 'en', 'posix')).toContain('UTF-8 file');
    expect(guideFor('ai_video', 'en', 'powershell')).toContain('GBK console');
    expect(guideFor('ai_video', 'zh-CN', 'powershell')).toContain('--data-binary');
  });

  it('falls back to <base> when no origin can be determined', () => {
    const text = renderGuide({
      view: viewOf('ai_image'),
      origin: null,
      locale: 'en',
      shell: 'posix',
    });
    expect(text).toContain('curl -X POST <base>/api/v1/media/images/generations');
  });
});

describe('the error table names the next step, not only the code (spec CG 4.7)', () => {
  it('explains retryable on upstream_unavailable in every capability', () => {
    for (const id of CAPABILITY_IDS) {
      const text = guideFor(id, 'en', 'posix');
      expect(text, id).toContain('upstream_unavailable');
      expect(text, id).toContain('"retryable"');
      expect(text, id).toContain('too_many_jobs / too_many_inflight');
    }
  });

  it('tells only the asynchronous capabilities about the task-level codes', () => {
    expect(guideFor('ai_video', 'en', 'posix')).toContain('job.error.code');
    expect(guideFor('ai_video', 'en', 'posix')).toContain('submission_unknown');
    for (const id of CAPABILITY_IDS.filter((entry) => !CAPABILITY_HINTS[entry].isAsync)) {
      expect(guideFor(id, 'en', 'posix'), id).not.toContain('job.error.code');
    }
  });

  it('keeps both locales with their own headings', () => {
    expect(guideFor('tts', 'en', 'posix')).toContain('## Errors');
    expect(guideFor('tts', 'zh-CN', 'posix')).toContain('## 错误处理');
  });
});
