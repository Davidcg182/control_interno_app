import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { withEntityContext } from '../src/client.ts';
import { isolationProbes } from './fixtures/isolation-probe.schema.ts';
import { newEntityId, ownerPool, runtimeDatabase } from './harness.ts';

const owner = ownerPool();
const runtime = runtimeDatabase();

afterAll(async () => {
  await owner.end();
  await runtime.close();
});

const insufficientPrivilege = '42501';

function sqlStateOf(error: unknown): string | undefined {
  for (let current = error; current instanceof Error; current = current.cause) {
    if ('code' in current && typeof current.code === 'string') return current.code;
  }
  return undefined;
}

async function sqlStateOfFailure(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
  } catch (error) {
    return sqlStateOf(error);
  }
  throw new Error('Expected the statement to fail');
}

async function seed(entityId: string, ...labels: string[]): Promise<void> {
  for (const label of labels) {
    await owner.query('insert into isolation_probes (entity_id, label) values ($1, $2)', [
      entityId,
      label,
    ]);
  }
}

async function labelsOwnedBy(entityId: string): Promise<string[]> {
  const { rows } = await owner.query<{ label: string }>(
    'select label from isolation_probes where entity_id = $1 order by label',
    [entityId],
  );
  return rows.map((r) => r.label);
}

async function twoSeededEntities(): Promise<{ a: string; b: string }> {
  const a = newEntityId();
  const b = newEntityId();
  await seed(a, 'a-1', 'a-2');
  await seed(b, 'b-1');
  return { a, b };
}

describe('row level security on an entity-scoped table, queried without any filter', () => {
  it('reads only the rows of the entity in context', async () => {
    const { a, b } = await twoSeededEntities();

    const rows = await withEntityContext(runtime.db, a, (tx) =>
      tx.select({ label: isolationProbes.label }).from(isolationProbes),
    );

    expect(rows.map((r) => r.label).sort()).toEqual(['a-1', 'a-2']);
    expect(await labelsOwnedBy(b)).toEqual(['b-1']);
  });

  it('rejects inserting a row for another entity', async () => {
    const { a, b } = await twoSeededEntities();

    const state = await sqlStateOfFailure(
      withEntityContext(runtime.db, a, (tx) =>
        tx.insert(isolationProbes).values({ entityId: b, label: 'b-forged' }),
      ),
    );

    expect(state).toBe(insufficientPrivilege);
    expect(await labelsOwnedBy(b)).toEqual(['b-1']);
  });

  it('rejects moving a row to another entity', async () => {
    const { a, b } = await twoSeededEntities();

    const state = await sqlStateOfFailure(
      withEntityContext(runtime.db, a, (tx) =>
        tx.update(isolationProbes).set({ entityId: b }).where(eq(isolationProbes.label, 'a-1')),
      ),
    );

    expect(state).toBe(insufficientPrivilege);
    expect(await labelsOwnedBy(a)).toEqual(['a-1', 'a-2']);
  });

  it('updates and deletes only the rows of the entity in context', async () => {
    const { a, b } = await twoSeededEntities();

    await withEntityContext(runtime.db, a, async (tx) => {
      await tx.update(isolationProbes).set({ label: 'renamed' });
      await tx.delete(isolationProbes);
    });

    expect(await labelsOwnedBy(a)).toEqual([]);
    expect(await labelsOwnedBy(b)).toEqual(['b-1']);
  });

  it('shows nothing and accepts nothing without an entity in context', async () => {
    const { a } = await twoSeededEntities();

    const rows = await runtime.db.select().from(isolationProbes);
    const state = await sqlStateOfFailure(
      runtime.db.insert(isolationProbes).values({ entityId: a, label: 'a-no-context' }),
    );

    expect(rows).toEqual([]);
    expect(state).toBe(insufficientPrivilege);
  });

  it('does not leak the entity to the next transaction on the same pooled connection', async () => {
    const { a } = await twoSeededEntities();
    const single = runtimeDatabase(1);

    await withEntityContext(single.db, a, (tx) => tx.select().from(isolationProbes));
    const leftover = await single.db.execute<{ value: string | null }>(
      sql`select current_setting('app.entity_id', true) as value`,
    );
    const rows = await single.db.select().from(isolationProbes);
    await single.close();

    expect(leftover.rows[0]?.value).toBe('');
    expect(rows).toEqual([]);
  });

  it('keeps concurrent transactions of different entities apart', async () => {
    const { a, b } = await twoSeededEntities();
    const pair = runtimeDatabase(2);
    const labelsSeenBy = (entityId: string) =>
      withEntityContext(pair.db, entityId, async (tx) => {
        await tx.execute(sql`select pg_sleep(0.2)`);
        const rows = await tx.select({ label: isolationProbes.label }).from(isolationProbes);
        return rows.map((r) => r.label).sort();
      });

    const [seenByA, seenByB] = await Promise.all([labelsSeenBy(a), labelsSeenBy(b)]);
    await pair.close();

    expect(seenByA).toEqual(['a-1', 'a-2']);
    expect(seenByB).toEqual(['b-1']);
  });

  it('cannot be switched off by the application role', async () => {
    const { b } = await twoSeededEntities();

    const disabling = await sqlStateOfFailure(
      runtime.db.execute(sql`alter table isolation_probes disable row level security`),
    );
    const bypassing = await sqlStateOfFailure(
      withEntityContext(runtime.db, b, async (tx) => {
        await tx.execute(sql`set local row_security = off`);
        return tx.select().from(isolationProbes);
      }),
    );

    expect(disabling).toBe(insufficientPrivilege);
    expect(bypassing).toBe(insufficientPrivilege);
  });
});
