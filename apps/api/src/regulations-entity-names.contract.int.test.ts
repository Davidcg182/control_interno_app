import { runtimeDatabase } from '@app/database/testing';
import { describeRegulationsEntityNamesContract } from '@app/regulations/application/testing';
import { afterAll } from 'vitest';
import { composePlatform, noMail, regulationsEntityNamesOf } from './composition-root.ts';

const { db, close } = runtimeDatabase();
const platform = composePlatform(db, noMail);

afterAll(close);

describeRegulationsEntityNamesContract('platform through the composition root', () => ({
  entityNames: regulationsEntityNamesOf(platform),
  plantEntity: async (name) => {
    const entity = await platform.provisionEntity({ name });
    if (!entity.ok) throw new Error(entity.error);
    return entity.value.entityId;
  },
}));
