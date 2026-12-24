import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { afterAll, describe, expect, it } from 'vitest';
import {
  developmentEntityId,
  developmentOperator,
  developmentUsers,
  seedDevelopment,
} from './seed.ts';

const issuer = 'http://localhost:8080/realms/control-interno';
const { db, close } = runtimeDatabase();
const owner = ownerPool();

afterAll(async () => {
  await close();
  await owner.end();
});

describe('development seed', () => {
  it('leaves one development entity with the three roles, however many times it runs', async () => {
    await seedDevelopment(db, issuer);
    await seedDevelopment(db, issuer);

    const { rows } = await owner.query(
      `select e.name, r.name as role, count(rc.capability)::int as capabilities
         from entities e
         join roles r on r.entity_id = e.entity_id
         join role_capabilities rc on rc.role_id = r.id
        where e.entity_id = $1
        group by e.name, r.name
        order by 3 desc`,
      [developmentEntityId],
    );
    expect(rows).toEqual([
      { name: 'Alcaldía de desarrollo', role: 'Jefe de Control', capabilities: 15 },
      { name: 'Alcaldía de desarrollo', role: 'Auditor', capabilities: 5 },
      { name: 'Alcaldía de desarrollo', role: 'Auxiliar', capabilities: 2 },
    ]);
  });

  it('registers once each fictitious user of the development realm, with its role', async () => {
    await seedDevelopment(db, issuer);
    const second = await seedDevelopment(db, issuer);

    expect(second.users).toEqual(developmentUsers.map(() => 'already_present'));
    const { rows } = await owner.query(
      `select u.email, u.status, i.issuer, i.subject, r.name as role
         from users u
         join external_identities i on i.user_id = u.id and i.entity_id = u.entity_id
         join user_roles ur on ur.user_id = u.id and ur.entity_id = u.entity_id
         join roles r on r.id = ur.role_id and r.entity_id = ur.entity_id
        where u.entity_id = $1
        order by u.email`,
      [developmentEntityId],
    );
    expect(rows).toEqual(
      [
        ['auditor', 'Auditor', '3f6c1a52-7d0e-4b8a-9c41-2e5f8d7a6b10'],
        ['auxiliar', 'Auxiliar', '8b1d4e2a-6c3f-4a9b-b7d5-1f0e9c8a7b21'],
        ['jefe', 'Jefe de Control', 'c4a7f9d3-2b8e-4f16-a053-9d6c1e7b4a32'],
      ].map(([user, role, subject]) => ({
        email: `${String(user)}@control-interno.test`,
        status: 'active',
        issuer,
        subject,
        role,
      })),
    );
  });

  it('registers the operator in the internal entity, apart from the development one', async () => {
    await seedDevelopment(db, issuer);
    const second = await seedDevelopment(db, issuer);

    expect(second.operator).toBe('already_present');
    const { rows } = await owner.query(
      `select e.name, u.status, i.issuer, r.name as role
         from users u
         join entities e on e.entity_id = u.entity_id
         join external_identities i on i.user_id = u.id
         join user_roles ur on ur.user_id = u.id
         join roles r on r.id = ur.role_id
        where i.subject = $1`,
      [developmentOperator.subject],
    );
    expect(rows).toEqual([{ name: 'Plataforma', status: 'active', issuer, role: 'Operador' }]);
  });
});
