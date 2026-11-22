/**
 * The copy of capability awareness (AC-CA-21): the two dictionaries agree key for key and
 * placeholder for placeholder, every code the server can send has a sentence, the components
 * keep to the console's source rules, and the new files stay inside the size limits.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COUNTER_IDS,
  COUNTER_KEYS,
  EXAMPLE_KEYS,
  EXECUTOR_HINT_KEYS,
  EXECUTOR_KEYS,
  MODE_KEYS,
  ORIGIN_PROBLEM_KEYS,
  SOURCE_KEYS,
  WARNING_KEYS,
  describeReason,
  readinessTone,
} from '@/components/console/intelligence/capability/capability-copy';
import {
  CAPABILITY_SOURCES,
  CAPABILITY_WARNINGS,
  DRY_RUN_MODES,
  EXECUTOR_CLASSES,
  READINESS_STATES,
} from '@/components/console/intelligence/capability/capability-types';
import { agentCapability as enAgent } from '@/i18n/messages/en/agent-capability';
import { intelligenceCapability as enIntelligence } from '@/i18n/messages/en/intelligence-capability';
import { agentCapability as zhAgent } from '@/i18n/messages/zh-CN/agent-capability';
import { intelligenceCapability as zhIntelligence } from '@/i18n/messages/zh-CN/intelligence-capability';
import { en as enTree } from '@/i18n/messages/en';
import { zhCN as zhTree } from '@/i18n/messages/zh-CN';
import { en, enTranslator, zh } from '../support/i18n';

const HAN = /[一-鿿]/;
const holes = (value: string): string[] =>
  [...value.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((match) => match[1] ?? '').sort();

const NAMESPACES = [
  ['intelligence', enIntelligence, zhIntelligence, /^intelligence\.(capability|tabs\.capability)/],
  ['agent', enAgent, zhAgent, /^agent\.capability\./],
] as const;

describe.each(NAMESPACES)('the %s capability dictionary', (_name, english, chinese, namespace) => {
  const keys = Object.keys(english);

  it('defines the same keys in both languages', () => {
    expect(Object.keys(chinese).sort()).toEqual([...keys].sort());
  });

  it('keeps every key in its namespace, in camelCase', () => {
    for (const key of keys) {
      expect(key).toMatch(namespace);
      expect(key).toMatch(/^[a-z]+(\.[A-Za-z0-9]+)+$/);
    }
  });

  it('keeps the placeholders of the English text in the Chinese text', () => {
    for (const key of keys) {
      const k = key as keyof typeof english;
      expect(holes(chinese[k as keyof typeof chinese]), key).toEqual(holes(english[k]));
    }
  });

  it('translates every key: Chinese has Han characters, English has none', () => {
    for (const key of keys) {
      expect(HAN.test(chinese[key as keyof typeof chinese]), `${key} (zh)`).toBe(true);
      expect(HAN.test(english[key as keyof typeof english]), `${key} (en)`).toBe(false);
    }
  });

  it('is merged into both dictionaries the screens read', () => {
    for (const key of keys) {
      expect(enTree[key as keyof typeof enTree], key).toBe(english[key as keyof typeof english]);
      expect(zhTree[key as keyof typeof zhTree], key).toBe(chinese[key as keyof typeof chinese]);
    }
  });
});

describe('the honest estimate', () => {
  it('says 300-450 tokens when triggered and none when not, in both languages', () => {
    expect(en('intelligence.capability.estimate')).toMatch(/300-450 tokens.*none/);
    expect(zh('intelligence.capability.estimate')).toContain('300–450');
    expect(zh('intelligence.capability.estimate')).toContain('0');
  });
});

describe('the code -> copy tables', () => {
  it('cover every warning, source, executor class and dry-run form the server can send', () => {
    expect(Object.keys(WARNING_KEYS).sort()).toEqual([...CAPABILITY_WARNINGS].sort());
    expect(Object.keys(SOURCE_KEYS).sort()).toEqual([...CAPABILITY_SOURCES].sort());
    expect(Object.keys(EXECUTOR_KEYS).sort()).toEqual([...EXECUTOR_CLASSES].sort());
    expect(Object.keys(EXECUTOR_HINT_KEYS).sort()).toEqual([...EXECUTOR_CLASSES].sort());
    expect(Object.keys(MODE_KEYS).sort()).toEqual([...DRY_RUN_MODES].sort());
    expect(COUNTER_IDS).toEqual(['noExecutor', 'noOrigin', 'needInvalid', 'passFailed']);
    expect(Object.keys(EXAMPLE_KEYS).sort()).toEqual(['en', 'negative', 'zh']);
    expect(Object.keys(ORIGIN_PROBLEM_KEYS).sort()).toEqual(['invalid', 'tooLong']);
  });

  it('point only at keys that exist', () => {
    const all = [
      ...Object.values(WARNING_KEYS),
      ...Object.values(SOURCE_KEYS),
      ...Object.values(EXECUTOR_KEYS),
      ...Object.values(EXECUTOR_HINT_KEYS),
      ...Object.values(MODE_KEYS),
      ...Object.values(EXAMPLE_KEYS),
      ...Object.values(ORIGIN_PROBLEM_KEYS),
      ...COUNTER_IDS.flatMap((id) => [COUNTER_KEYS[id].label, COUNTER_KEYS[id].hint]),
    ];
    for (const key of all) expect(key in enTree, key).toBe(true);
  });

  it('gives every readiness state a tone, never colour as the only signal', () => {
    expect(READINESS_STATES.map(readinessTone)).toEqual([
      'neutral',
      'warning',
      'warning',
      'danger',
      'warning',
      'success',
    ]);
  });

  it('shows a reason token the console does not know as it is', () => {
    expect(describeReason(enTranslator.t, 'some_new_reason')).toBe('some_new_reason');
    expect(describeReason(enTranslator.t, 'no_intent')).toBe(
      en('intelligence.capability.reasonNoIntent'),
    );
  });
});

describe('the sources of the tab', () => {
  const roots = [
    'src/components/console/intelligence/capability',
    'src/components/console/api/intelligence-capability.ts',
    'src/components/console/agent/CapabilityHintsRow.tsx',
  ];

  function walk(path: string): string[] {
    if (!/\.tsx?$/.test(path)) {
      return readdirSync(path, { withFileTypes: true }).flatMap((entry) =>
        entry.isDirectory() ? walk(join(path, entry.name)) : [join(path, entry.name)],
      );
    }
    return [path];
  }

  const files = roots.flatMap(walk);
  const read = (file: string): string => readFileSync(file, 'utf8');

  it('finds the whole tab', () => {
    expect(files.length).toBeGreaterThanOrEqual(14);
  });

  it('holds no Han character: the copy lives in the dictionaries', () => {
    expect(files.filter((file) => HAN.test(read(file)))).toEqual([]);
  });

  it('never imports the server and never calls fetch itself', () => {
    expect(files.filter((file) => /from\s+['"]@\/lib\//.test(read(file)))).toEqual([]);
    expect(files.filter((file) => /\bfetch\s*\(/.test(read(file)))).toEqual([]);
  });

  it('reaches the api folder only through its barrel', () => {
    const offenders = files
      .filter((file) => !file.includes('console/api'))
      .filter((file) => /from\s+['"]@\/components\/console\/api\/[A-Za-z-]+['"]/.test(read(file)));
    expect(offenders).toEqual([]);
  });

  it('stays inside the size limits: 1000 lines a file and 100 columns a line', () => {
    for (const file of files) {
      const lines = read(file).split('\n');
      expect(lines.length, file).toBeLessThanOrEqual(1000);
      const wide = lines.filter((line) => line.replace(/\r$/, '').length > 100);
      expect(wide, `${file} has lines wider than 100 columns`).toEqual([]);
    }
  });

  it('keeps the animated bits behind the global reduced-motion rule', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    for (const file of files) {
      expect(read(file), file).not.toMatch(/\banimate-(spin|pulse|bounce)\b/);
    }
  });
});
