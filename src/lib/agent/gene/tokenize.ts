const STOP_WORDS: ReadonlySet<string> = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'are', 'was', 'you', 'your', 'from', 'have',
  'not', 'but', 'can', 'will', 'how', 'what', 'when', 'into', 'its', 'has', 'had', 'does',
]);

const CJK_STOP: ReadonlySet<string> = new Set([
  '的了', '怎么', '什么', '一个', '可以', '我们',
]);

const WORD = /[a-z0-9_]{2,}/g;
const CJK_RUN = /[㐀-鿿]+/g;

/**
 * Mixed Chinese/English tokenizer (spec 5.8.3): lower-case ASCII words of two or more
 * characters, plus bigrams over each run of CJK characters (a lone CJK character is kept).
 */
export function tokenize(text: string): string[] {
  const lower = text.normalize('NFKC').toLowerCase();
  const out: string[] = [];
  for (const word of lower.match(WORD) ?? []) {
    if (!STOP_WORDS.has(word)) out.push(word);
  }
  for (const run of lower.match(CJK_RUN) ?? []) {
    if (run.length === 1) {
      out.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      const gram = run.slice(i, i + 2);
      if (!CJK_STOP.has(gram)) out.push(gram);
    }
  }
  return out;
}

/** Distinct tokens, order preserved. */
export function uniqueTokens(text: string): string[] {
  return [...new Set(tokenize(text))];
}
