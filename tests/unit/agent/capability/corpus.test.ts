import { describe, expect, it } from 'vitest';
import { detectIntent } from '@/lib/agent/capability/intent';
import { CAPABILITY_IDS, type CapabilityId } from '@/lib/media/types';
import { conversation, user } from '../helpers/conv';
import corpusEn from './corpus-en.json';
import corpusZh from './corpus-zh.json';

interface Corpus {
  positives: { text: string; id: CapabilityId }[];
  negatives: { text: string; against: CapabilityId | null }[];
}

function hitsOf(text: string): CapabilityId[] {
  const conv = conversation([user(text)], text);
  return detectIntent(conv).map((hit) => hit.id);
}

function measure(corpus: Corpus): { precision: number; recall: number } {
  let truePositive = 0;
  let falsePositive = 0;
  let falseNegative = 0;
  for (const sample of corpus.positives) {
    const hits = hitsOf(sample.text);
    if (hits.includes(sample.id)) truePositive += 1;
    else falseNegative += 1;
    falsePositive += hits.filter((id) => id !== sample.id).length;
  }
  for (const sample of corpus.negatives) falsePositive += hitsOf(sample.text).length;
  return {
    precision: truePositive / Math.max(1, truePositive + falsePositive),
    recall: truePositive / Math.max(1, truePositive + falseNegative),
  };
}

const CORPORA: [string, Corpus][] = [
  ['zh', corpusZh as Corpus],
  ['en', corpusEn as Corpus],
];

describe.each(CORPORA)('intent corpus (%s, AC-CA-2)', (_name, corpus) => {
  it('has at least 8 positives and 8 negatives for every capability', () => {
    for (const id of CAPABILITY_IDS) {
      expect(corpus.positives.filter((s) => s.id === id).length).toBeGreaterThanOrEqual(8);
      expect(corpus.negatives.filter((s) => s.against === id).length).toBeGreaterThanOrEqual(8);
    }
  });

  it('reaches precision 0.95 and recall 0.80', () => {
    const { precision, recall } = measure(corpus);
    expect(precision).toBeGreaterThanOrEqual(0.95);
    expect(recall).toBeGreaterThanOrEqual(0.8);
  });

  it('never fires on a negative sample', () => {
    const fired = corpus.negatives.filter((sample) => hitsOf(sample.text).length > 0);
    expect(fired.map((sample) => sample.text)).toEqual([]);
  });

  it('finds every positive sample (a miss names the sentence to extend the lexicon for)', () => {
    const missed = corpus.positives.filter((sample) => !hitsOf(sample.text).includes(sample.id));
    expect(missed.map((sample) => sample.text)).toEqual([]);
  });
});
