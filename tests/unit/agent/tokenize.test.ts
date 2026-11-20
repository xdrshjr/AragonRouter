import { describe, expect, it } from 'vitest';
import { cosine, decodeVec, embed, encodeVec } from '@/lib/agent/gene/hashvec';
import { tokenize } from '@/lib/agent/gene/tokenize';

describe('tokenize', () => {
  it('splits CJK runs into bigrams and keeps ASCII words', () => {
    expect(tokenize('数据库连接 pool_size')).toEqual(
      expect.arrayContaining(['数据', '据库', '库连', '连接', 'pool_size']),
    );
  });

  it('drops stop words and single ASCII letters', () => {
    expect(tokenize('the a cat and dog')).toEqual(['cat', 'dog']);
  });
});

describe('hashvec', () => {
  it('is deterministic and unit length', () => {
    const a = embed('commit message style');
    const b = embed('commit message style');
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(cosine(a, b)).toBeCloseTo(1, 5);
  });

  it('round-trips through the int8 base64 form', () => {
    const vec = embed('提交信息规范');
    const back = decodeVec(encodeVec(vec));
    expect(back).not.toBeNull();
    expect(cosine(vec, back as Float32Array)).toBeGreaterThan(0.99);
  });

  it('ranks related text above unrelated text', () => {
    const q = embed('how to write a commit message');
    expect(cosine(q, embed('commit message style'))).toBeGreaterThan(cosine(q, embed('database pool size')));
  });

  it('rejects a malformed stored vector', () => {
    expect(decodeVec('AAAA')).toBeNull();
    expect(decodeVec(null)).toBeNull();
  });
});
