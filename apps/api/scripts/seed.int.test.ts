import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { developmentAuditorSubject, developmentEntityId, seedDevelopment } from './seed.ts';

const issuer = 'http://localhost:8080/realms/control-interno';
const { db, close } = runtimeDatabase();
const owner = ownerPool();

afterAll(async () => {
  await close();
  await owner.end();
});

describe('development seed', () => {
  it('leaves one development entity with one Auditor role, however many times it runs', async () => {
    await seedDevelopment(db, issuer);
    await seedDevelopment(db, issuer);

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
        capabilities: [
          'audits:access',
          'audits:audit:create',
          'audits:audit:read',
          'audits:audit:update',
        ],
      },
    ]);
  });

  it('registers the fictitious auditor of the development realm once, with the Auditor role', async () => {
    await seedDevelopment(db, issuer);
    await seedDevelopment(db, issuer);

    const { rows } = await owner.query(
      `select u.display_name, u.status, i.issuer, i.subject, r.name as role
         from users u
         join external_identities i on i.user_id = u.id and i.entity_id = u.entity_id
         join user_roles ur on ur.user_id = u.id and ur.entity_id = u.entity_id
         join roles r on r.id = ur.role_id and r.entity_id = ur.entity_id
        where u.entity_id = $1`,
      [developmentEntityId],
    );
    expect(rows).toEqual([
      {
        display_name: 'Auditor de desarrollo',
        status: 'active',
        issuer,
        subject: developmentAuditorSubject,
        role: 'Auditor',
      },
    ]);
  });
});
