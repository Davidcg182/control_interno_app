import { describe, expect, it } from 'vitest';
import { listRegulationsInForce } from './list-regulations-in-force.ts';
import { plantRequests, testGuide, testSources } from './testing/index.ts';

describe('listRegulationsInForce', () => {
  it('shows the norms in force today with their scope, and nobody who signed them (CA1)', async () => {
    const { deps, head } = await plantRequests();

    expect(await listRegulationsInForce(deps, { actor: head })).toEqual({
      ok: true,
      value: [
        {
          code: testGuide.code,
          title: testGuide.title,
          kind: 'guide',
          url: testGuide.url,
          articlePrefixes: [],
          effectiveFrom: '2026-12-08',
          officialVersion: '5',
        },
        {
          code: testSources.ley87.code,
          title: testSources.ley87.title,
          kind: 'law',
          url: testSources.ley87.url,
          articlePrefixes: [],
          effectiveFrom: '2026-12-09',
        },
      ],
    });
  });

  it('leaves out a norm not in force yet, and refuses who has no access', async () => {
    const { deps, head } = await plantRequests();
    const listed = await listRegulationsInForce(
      { ...deps, today: () => '2026-12-08' },
      { actor: head },
    );

    expect(listed.ok && listed.value.map((r) => r.code)).toEqual([testGuide.code]);
    const actor = { ...head, capabilities: ['audits:access'] };
    expect(await listRegulationsInForce(deps, { actor })).toEqual({
      ok: false,
      error: 'forbidden',
    });
  });
});
