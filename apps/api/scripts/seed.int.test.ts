import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { developmentEntityId, seedDevelopment } from './seed.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();

afterAll(async () => {
  await close();
  await owner.end();
});

describe('development seed', () => {
  it('leaves one development entity with one Auditor role, however many times it runs', async () => {
    await seedDevelopment(db);
    await seedDevelopment(db);

    const { rows } = await owner.query(
      `select e.name, r.name as role, array_agg(rc.capability order by rc.capability) as capabilities
         from entities e
         join roles r on r.entity_id = e.entity_id
         join role_capabilities rc on rc.role_id = r.id
        where e.entity_id = $1
        group by e.name, r.name`,
      [developmentEntityId],
    );
    expect(rows).toEqual([
      {
        name: 'Alcaldía de desarrollo',
        role: 'Auditor',
        capabilities: ['audits:access', 'audits:audit:create', 'audits:audit:read'],
      },
    ]);
  });
});
