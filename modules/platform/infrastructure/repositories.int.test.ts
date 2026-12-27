import { withEntityContext } from '@app/database/client';
import { ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import { ExternalIdentity } from '../domain/external-identity.ts';
import { Entity } from '../domain/entity.ts';
import { Role } from '../domain/role.ts';
import { User } from '../domain/user.ts';
import { createDrizzleEntityRepository } from './drizzle-entity-repository.ts';
import { createDrizzleRoleRepository } from './drizzle-role-repository.ts';
import { createDrizzleUserRepository } from './drizzle-user-repository.ts';
import { userRoles } from './platform.schema.ts';

const catalogs = [{ module: 'audits', capabilities: ['audits:access', 'audits:audit:read'] }];
const { db, close } = runtimeDatabase();
const owner = ownerPool();
const entities = createDrizzleEntityRepository(db);
const roles = createDrizzleRoleRepository(db);
const users = createDrizzleUserRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

const valueOf = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

const identity = (subject = newId()) =>
  valueOf(ExternalIdentity.create({ issuer: 'https://idp.test', subject }));

async function plantEntity() {
  const entity = valueOf(Entity.create({ id: newId(), name: 'Alcaldía' }));
  const role = valueOf(
    Role.create(
      {
        id: newId(),
        entityId: entity.id,
        name: 'Auditor',
        capabilities: ['audits:access', 'audits:audit:read'],
      },
      catalogs,
    ),
  );
  valueOf(await entities.provision(entity, [role]));
  const user = valueOf(User.create({ id: newId(), entityId: entity.id, displayName: 'Ana' }));
  valueOf(await users.register(user, identity(), role.id));
  return { entityId: entity.id, roleId: role.id, userId: user.id };
}

function pgErrorCode(error: unknown): unknown {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ('code' in e && typeof e.code === 'string') return e.code;
  }
  return undefined;
}

describe('Drizzle repositories of platform', () => {
  it('provisions an entity with its default roles, visible only from its own context', async () => {
    const a = await plantEntity();
    const b = await plantEntity();

    expect(await entities.exists(a.entityId)).toBe(true);
    expect(await roles.findExistingIds(a.entityId, [a.roleId, b.roleId])).toEqual([a.roleId]);
  });

  it('reports an entity id already provisioned and writes nothing of the second attempt', async () => {
    const a = await plantEntity();
    const twin = valueOf(Entity.create({ id: a.entityId, name: 'Otra' }));
    const role = valueOf(
      Role.create({ id: newId(), entityId: a.entityId, name: 'Nuevo', capabilities: [] }, catalogs),
    );

    expect(await entities.provision(twin, [role])).toEqual({
      ok: false,
      error: 'already_provisioned',
    });
    expect(await entities.nameOf(a.entityId)).toBe('Alcaldía');
    expect(await roles.findIdByName(a.entityId, 'Nuevo')).toBeNull();
  });

  it('registers a user with its roles and finds it only within its entity', async () => {
    const a = await plantEntity();
    const b = await plantEntity();

    const found = await users.findById(a.entityId, a.userId);

    expect(
      found && [found.id, found.entityId, found.displayName, found.email, found.status],
    ).toEqual([a.userId, a.entityId, 'Ana', null, 'active']);
    expect(await users.findById(b.entityId, a.userId)).toBeNull();
    expect((await roles.capabilitiesOfUser(a.entityId, a.userId)).sort()).toEqual([
      'audits:access',
      'audits:audit:read',
    ]);
    expect(await roles.capabilitiesOfUser(b.entityId, a.userId)).toEqual([]);
  });

  it('reports an identity linked in another entity and saves nothing of the new user', async () => {
    const a = await plantEntity();
    const b = await plantEntity();
    const taken = identity();
    valueOf(await users.linkIdentity(a.entityId, a.userId, taken));
    const newcomer = valueOf(
      User.create({ id: newId(), entityId: b.entityId, displayName: 'Luis' }),
    );

    const result = await users.register(newcomer, taken, b.roleId);

    expect(result).toEqual({ ok: false, error: 'identity_already_linked' });
    const { rows } = await owner.query('select id from users where id = $1', [newcomer.id]);
    expect(rows).toEqual([]);
  });

  it('links a second identity and updates the status', async () => {
    const a = await plantEntity();

    expect(await users.linkIdentity(a.entityId, a.userId, identity())).toEqual({
      ok: true,
      value: undefined,
    });
    const user = await users.findById(a.entityId, a.userId);
    if (!user) throw new Error('user not found');
    await users.updateStatus(user.disable());

    expect((await users.findById(a.entityId, a.userId))?.status).toBe('disabled');
    const { rows } = await owner.query(
      'select count(*)::int as n from external_identities where user_id = $1',
      [a.userId],
    );
    expect(rows[0]).toEqual({ n: 2 });
  });

  it('replaces the identity a user has with an issuer, and keeps the one of another', async () => {
    const a = await plantEntity();
    const other = valueOf(ExternalIdentity.create({ issuer: 'https://otro.test', subject: 'x' }));
    valueOf(await users.linkIdentity(a.entityId, a.userId, other));
    const next = identity();

    expect(await users.replaceIdentity(a.entityId, a.userId, next)).toEqual({
      ok: true,
      value: undefined,
    });

    expect(await users.identityOf(a.entityId, a.userId, next.issuer)).toEqual(next);
    expect(await users.identityOf(a.entityId, a.userId, other.issuer)).toEqual(other);
  });

  it('refuses an identity of another person and leaves both as they were', async () => {
    const a = await plantEntity();
    const b = await plantEntity();
    const taken = identity();
    const own = identity();
    valueOf(await users.replaceIdentity(a.entityId, a.userId, taken));
    valueOf(await users.replaceIdentity(b.entityId, b.userId, own));

    expect(await users.replaceIdentity(b.entityId, b.userId, taken)).toEqual({
      ok: false,
      error: 'identity_already_linked',
    });

    expect(await users.identityOf(a.entityId, a.userId, taken.issuer)).toEqual(taken);
    expect(await users.identityOf(b.entityId, b.userId, own.issuer)).toEqual(own);
  });

  it('neither reads nor replaces an identity from another entity', async () => {
    const a = await plantEntity();
    const b = await plantEntity();
    const own = identity();
    valueOf(await users.replaceIdentity(a.entityId, a.userId, own));

    expect(await users.identityOf(b.entityId, a.userId, own.issuer)).toBeNull();
    const attempt = await users.replaceIdentity(b.entityId, a.userId, identity()).then(
      () => null,
      (error: unknown) => error,
    );

    expect(pgErrorCode(attempt)).toBe('23503');
    expect(await users.identityOf(a.entityId, a.userId, own.issuer)).toEqual(own);
  });

  it('reports a role name already used in the entity', async () => {
    const a = await plantEntity();
    const twin = valueOf(
      Role.create(
        { id: newId(), entityId: a.entityId, name: 'Auditor', capabilities: [] },
        catalogs,
      ),
    );

    expect(await roles.save(twin)).toEqual({ ok: false, error: 'duplicate_role_name' });
  });

  it('rejects, through the composite foreign key, a row of A that points at a role of B', async () => {
    const a = await plantEntity();
    const b = await plantEntity();

    // A user without a role yet: one that had a role would hit the one-per-user rule first.
    const roleless = valueOf(
      User.create({ id: newId(), entityId: a.entityId, displayName: 'Eva' }),
    );
    valueOf(await users.register(roleless, identity(), null));

    const attempt = withEntityContext(db, a.entityId, (tx) =>
      tx.insert(userRoles).values({ entityId: a.entityId, userId: roleless.id, roleId: b.roleId }),
    );

    expect(
      pgErrorCode(
        await attempt.then(
          () => null,
          (error: unknown) => error,
        ),
      ),
    ).toBe('23503');
  });
});
