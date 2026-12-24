import { newEntityId, ownerPool, runtimeDatabase } from '@app/database/testing';
import { newId } from '@app/kernel/id';
import { afterAll, describe, expect, it } from 'vitest';
import type { RegulationIngestion } from '../application/index.ts';
import { newSource, newVersion } from './corpus-test-data.ts';
import { createDrizzleCorpusRepository } from './drizzle-corpus-repository.ts';
import { regulationIngestions } from './regulations.schema.ts';
import { createDrizzleRegulationIngestionRepository } from './drizzle-regulation-ingestion-repository.ts';

const { db, close } = runtimeDatabase();
const owner = ownerPool();
const corpus = createDrizzleCorpusRepository(db);
const ingestions = createDrizzleRegulationIngestionRepository(db);

afterAll(async () => {
  await close();
  await owner.end();
});

async function plantSource() {
  const source = newSource();
  await corpus.saveSource(source);
  return source;
}

const running = (
  entityId: string,
  sourceId: string,
  overrides: Partial<RegulationIngestion> = {},
): RegulationIngestion => ({
  id: newId(),
  entityId,
  sourceId,
  status: 'running',
  requestedBy: newId(),
  startedAt: '2026-12-23T15:00:00.000Z',
  ...overrides,
});
const finishedAt = '2026-12-23T15:03:00.000Z';

describe('Drizzle regulation ingestion repository', () => {
  it('keeps one running ingestion per source, even when two start together (CA4)', async () => {
    const entityId = newEntityId();
    const [source, other] = [await plantSource(), await plantSource()];

    const started = await Promise.all([
      ingestions.start(running(entityId, source.id)),
      ingestions.start(running(entityId, source.id)),
    ]);

    expect([...started].sort()).toEqual([false, true]);
    expect(await ingestions.start(running(entityId, other.id))).toBe(true);
  });

  it('closes a running ingestion once and frees its source', async () => {
    const entityId = newEntityId();
    const source = await plantSource();
    const version = newVersion(source);
    await corpus.saveVersion(version, [], 'm');
    const first = running(entityId, source.id);
    await ingestions.start(first);

    await ingestions.finish(entityId, first.id, {
      status: 'created',
      versionId: version.id,
      finishedAt,
    });
    await ingestions.finish(entityId, first.id, {
      status: 'failed',
      failure: 'interrupted',
      finishedAt: '2026-12-23T15:20:00.000Z',
    });

    expect(await ingestions.find(entityId, first.id)).toEqual({
      ...first,
      status: 'created',
      versionId: version.id,
      finishedAt,
    });
    expect(await ingestions.start(running(entityId, source.id))).toBe(true);
  });

  it('keeps the file of a guide and the reason of a failure, and reads the latest by source', async () => {
    const entityId = newEntityId();
    const source = await plantSource();
    const old = running(entityId, source.id);
    await ingestions.start(old);
    await ingestions.finish(entityId, old.id, {
      status: 'failed',
      failure: 'fetch_timeout',
      finishedAt,
    });
    const file = {
      officialVersion: '5',
      sourceFile: 'Guia_V5.pdf',
      rawObjectKey: `regulations/${source.code}/${'p'.repeat(64)}.pdf`,
    };
    const latest = running(entityId, source.id, { startedAt: '2026-12-23T16:00:00.000Z', file });
    await ingestions.start(latest);

    expect(await ingestions.find(entityId, old.id)).toMatchObject({
      status: 'failed',
      failure: 'fetch_timeout',
    });
    expect(await ingestions.latestBySource(entityId)).toEqual([latest]);
  });

  it('keeps the scope asked for, also the whole norm, and the articles that were missing (CA9)', async () => {
    const entityId = newEntityId();
    const source = await plantSource();
    const scoped = running(entityId, source.id, { articlePrefixes: ['2.2.5', '2.2.6'] });
    await ingestions.start(scoped);

    await ingestions.finish(entityId, scoped.id, {
      status: 'failed',
      failure: 'no_articles_in_scope',
      missingArticles: ['2.2.6'],
      finishedAt,
    });

    expect(await ingestions.find(entityId, scoped.id)).toEqual({
      ...scoped,
      status: 'failed',
      failure: 'no_articles_in_scope',
      missingArticles: ['2.2.6'],
      finishedAt,
    });
    const whole = running(entityId, source.id, { articlePrefixes: [] });
    await ingestions.start(whole);
    expect(await ingestions.find(entityId, whole.id)).toEqual(whole);
  });

  it('hides an ingestion from another entity, also without a filter (RLS)', async () => {
    const [entityId, stranger] = [newEntityId(), newEntityId()];
    const source = await plantSource();
    const ingestion = running(entityId, source.id);
    await ingestions.start(ingestion);

    await ingestions.finish(stranger, ingestion.id, {
      status: 'failed',
      failure: 'interrupted',
      finishedAt,
    });

    expect(await ingestions.find(stranger, ingestion.id)).toBeNull();
    expect(await ingestions.latestBySource(stranger)).toEqual([]);
    expect(await ingestions.find(entityId, ingestion.id)).toEqual(ingestion);
    const unfiltered = await db.select().from(regulationIngestions);
    expect(unfiltered).toEqual([]);
  });
});
