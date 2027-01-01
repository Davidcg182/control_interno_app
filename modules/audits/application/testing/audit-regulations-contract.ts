import { describe, expect, it } from 'vitest';
import type { AuditRegulations, RegulationSearchAnswer } from '../ports.ts';

// What the regulations side must hold for the contract: two national norms in force on asOf, a
// document of entityId, and queries that find them or name the norm left out.
export interface AuditRegulationsFixture {
  asOf: string;
  entityId: string;
  otherEntityId: string;
  chosen: { code: string; title: string };
  notChosen: { code: string; title: string };
  entityDocumentCode: string;
  query: string;
  referenceToNotChosen: string;
}

const sourcesOf = (answer: { ok: boolean; value?: RegulationSearchAnswer }) =>
  answer.ok && answer.value?.outcome === 'source' ? answer.value.sources : [];

// Consumer side of the regulations module: runs against the fake and against the adapter the
// composition root wires (CA9), so both keep the promises the audit use cases rely on.
export function describeAuditRegulationsContract(
  name: string,
  setup: () =>
    | { regulations: AuditRegulations; fixture: AuditRegulationsFixture }
    | Promise<{ regulations: AuditRegulations; fixture: AuditRegulationsFixture }>,
): void {
  describe(`AuditRegulations contract (${name})`, () => {
    it('lists the national norms in force by code, with their titles and without entity documents', async () => {
      const { regulations, fixture } = await setup();

      const available = await regulations.listAvailable({ asOf: fixture.asOf });

      for (const norm of [fixture.chosen, fixture.notChosen]) {
        expect(available).toContainEqual({
          ...norm,
          versionId: expect.stringMatching(/\S/) as unknown,
        });
      }
      expect(available.map((r) => r.code)).toEqual(available.map((r) => r.code).sort());
      expect(available.map((r) => r.code)).not.toContain(fixture.entityDocumentCode);
    });

    it('answers none_selected, with an explanation, when the audit chose no norm', async () => {
      const { regulations, fixture } = await setup();

      expect(
        await regulations.search({
          entityId: fixture.entityId,
          query: fixture.query,
          asOf: fixture.asOf,
          codes: [],
        }),
      ).toEqual({
        ok: true,
        value: {
          outcome: 'no_source',
          reason: 'none_selected',
          explanation: expect.stringMatching(/\S/) as unknown,
        },
      });
    });

    it('finds the chosen norms and the documents of the entity, as plain citations', async () => {
      const { regulations, fixture } = await setup();

      const sources = sourcesOf(
        await regulations.search({
          entityId: fixture.entityId,
          query: fixture.query,
          asOf: fixture.asOf,
          codes: [fixture.chosen.code],
        }),
      );

      expect(new Set(sources.map((s) => s.documentCode))).toEqual(
        new Set([fixture.chosen.code, fixture.entityDocumentCode]),
      );
      for (const source of sources) {
        expect(source).toEqual({
          documentCode: expect.any(String) as unknown,
          documentTitle: expect.any(String) as unknown,
          citation: expect.stringMatching(/\S/) as unknown,
          quote: expect.stringMatching(/\S/) as unknown,
          similarity: expect.any(Number) as unknown,
        });
      }
    });

    it('never shows the documents of one entity to another', async () => {
      const { regulations, fixture } = await setup();

      const sources = sourcesOf(
        await regulations.search({
          entityId: fixture.otherEntityId,
          query: fixture.query,
          asOf: fixture.asOf,
          codes: [fixture.chosen.code],
        }),
      );

      expect(sources.map((s) => s.documentCode)).not.toContain(fixture.entityDocumentCode);
    });

    it('answers outside_selection to a reference to a norm the audit did not choose', async () => {
      const { regulations, fixture } = await setup();

      const answer = await regulations.search({
        entityId: fixture.entityId,
        query: fixture.referenceToNotChosen,
        asOf: fixture.asOf,
        codes: [fixture.chosen.code],
      });

      expect(answer).toMatchObject({
        ok: true,
        value: { outcome: 'no_source', reason: 'outside_selection' },
      });
    });

    it('finds passages of each norm given, and of nothing else, with what a citation needs', async () => {
      const { regulations, fixture } = await setup();
      const { chosen, notChosen, query, asOf } = fixture;

      const passagesOf = async (codes: string[]) => {
        const found = await regulations.findPassages({ query, asOf, codes, perNorm: 1 });
        if (!found.ok) throw new Error(found.error);
        return found.value;
      };

      const both = await passagesOf([chosen.code, notChosen.code]);
      // The version in force is the one that is read.
      const inForce = new Map(
        (await regulations.listAvailable({ asOf })).map((r) => [r.code, r.versionId]),
      );
      expect(both.map((p) => p.versionId)).toEqual([
        inForce.get(chosen.code),
        inForce.get(notChosen.code),
      ]);
      expect(both.map((p) => p.documentCode)).toEqual([chosen.code, notChosen.code]);
      for (const passage of both) {
        expect(passage).toEqual({
          passageId: expect.any(String) as unknown,
          versionId: expect.any(String) as unknown,
          documentCode: expect.any(String) as unknown,
          location: expect.stringMatching(/\S/) as unknown,
          citation: expect.stringContaining(passage.location) as unknown,
          heading: expect.stringMatching(/\S/) as unknown,
          // Only the items of a list have one.
          ...('leadIn' in passage ? { leadIn: expect.stringMatching(/\S/) as unknown } : {}),
          text: expect.stringMatching(/\S/) as unknown,
        });
      }
      expect(both[0]?.citation).toContain(chosen.title);
      expect(await passagesOf([fixture.entityDocumentCode])).toEqual([]);
      expect(await passagesOf([])).toEqual([]);
    });
  });
}
