import { expect, it, vi } from 'vitest';
import { parseInstallSummary, listSkillInstallations } from '@/components/console/api/skill-install';
it('rejects accidental secret fields and malformed summaries', () => {
  expect(() => parseInstallSummary({apiKey:'secret'})).toThrow();
});
it('uses the same-origin console transport and returns bounded typed history', async () => {
  const fetch = vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response('{"data":[]}',
    {headers:{'content-type':'application/json'}}));
  expect(await listSkillInstallations()).toEqual([]);
  expect(fetch.mock.calls[0]?.[0]).toBe('/api/me/skill-installs');
  expect(fetch.mock.calls[0]?.[1]).toMatchObject({credentials:'same-origin',cache:'no-store'});
});
