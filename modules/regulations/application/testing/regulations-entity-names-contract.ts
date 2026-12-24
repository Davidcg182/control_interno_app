import { newId } from '@app/kernel/id';
import { describe, expect, it } from 'vitest';
import type { RegulationsEntityNames } from '../ports.ts';

export interface RegulationsEntityNamesContractSetup {
  entityNames: RegulationsEntityNames;
  plantEntity: (name: string) => Promise<string>;
}

// Runs against the fake and against the adapter the composition root wires to the platform.
export function describeRegulationsEntityNamesContract(
  name: string,
  setup: () => RegulationsEntityNamesContractSetup,
): void {
  describe(`RegulationsEntityNames contract (${name})`, () => {
    it('answers the name of each entity in one call, leaving out an unknown one', async () => {
      const { entityNames, plantEntity } = setup();
      const [itagui, envigado] = [await plantEntity('Itagüí'), await plantEntity('Envigado')];

      const names = await entityNames.namesOf([itagui, newId(), envigado]);

      expect(names).toHaveLength(2);
      expect(names).toEqual(
        expect.arrayContaining([
          { entityId: itagui, name: 'Itagüí' },
          { entityId: envigado, name: 'Envigado' },
        ]),
      );
    });

    it('answers nothing for nobody', async () => {
      expect(await setup().entityNames.namesOf([])).toEqual([]);
    });
  });
}
