import type { Database } from '@app/database/client';
import { newId } from '@app/kernel/id';
import { ok } from '@app/kernel/result';
import { operatorEntityId } from '@app/platform/application';
import type { EmbeddingModel, SourceFetcher } from '@app/regulations/application';
import { wordVector } from '@app/regulations/application/testing';
import type { ObjectStorage } from '@app/storage/object-storage';
import {
  composeCorpusAdministration,
  composePlatform,
  noMail,
  operatorRole,
} from '../composition-root.ts';

// Bag of words padded to the 768 dimensions of the real column.
const padded = (text: string) => [...wordVector(text), ...new Array<number>(768 - 64).fill(0)];
export const wordEmbedder: EmbeddingModel = {
  model: 'fake-words',
  dimensions: 768,
  embedDocuments: (inputs) =>
    Promise.resolve(ok(inputs.map((i) => padded(`${i.title} ${i.text}`)))),
  embedQuery: (text) => Promise.resolve(ok(padded(text))),
};

export interface PlantedSource {
  code: string;
  title: string;
  kind: 'law' | 'decree' | 'guide';
  url: string;
  articlePrefixes?: string[];
}

// The corpus as the operator builds it: a real operator account and the use cases of the screen,
// against the database and the storage of the integration tests.
export async function corpusPlanter(deps: {
  db: Database;
  objectStorage: ObjectStorage;
  embedder: EmbeddingModel;
  fetcher: SourceFetcher;
}) {
  const platform = composePlatform(deps.db, noMail);
  await platform.ensureOperatorEntity();
  const roleId = await platform.roleIdByName({
    entityId: operatorEntityId,
    name: operatorRole.name,
  });
  if (!roleId) throw new Error('The operator role is missing');
  const identity = { issuer: 'https://idp.test/realms/control-interno', subject: newId() };
  const user = await platform.registerUser({
    entityId: operatorEntityId,
    displayName: 'Operador de prueba',
    ...identity,
    roleId,
  });
  if (!user.ok) throw new Error(user.error);
  const resolved = await platform.resolveActor(identity);
  if (!resolved.ok) throw new Error(resolved.error);
  const actor = resolved.value;
  const ingestionErrors: unknown[] = [];
  const administration = composeCorpusAdministration(deps.db, platform, deps, (error) => {
    ingestionErrors.push(error);
  });

  const sourceOf = async (code: string) => {
    const overview = await administration.getCorpusOverview({ actor });
    if (!overview.ok) throw new Error(overview.error);
    const source = overview.value.find((s) => s.code === code);
    if (!source) throw new Error(`No source ${code}`);
    return source;
  };

  const finished = async (code: string) => {
    for (;;) {
      const { lastIngestion } = await sourceOf(code);
      if (lastIngestion && lastIngestion.status !== 'running') return lastIngestion;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };

  const add = async (source: PlantedSource) => {
    const added = await administration.addCorpusSource({ actor, sourceId: newId(), ...source });
    if (!added.ok) throw new Error(added.error);
  };

  const load = async (
    code: string,
    file?: { officialVersion: string; sourceFile: string; bytes: Uint8Array },
    articlePrefixes?: string[],
  ) => {
    const requested = await administration.requestIngestion({
      actor,
      ingestionId: newId(),
      code,
      ...(file ? { file } : {}),
      ...(articlePrefixes ? { articlePrefixes } : {}),
    });
    if (!requested.ok) throw new Error(requested.error);
    const { status, versionId, failure } = await finished(code);
    if (!versionId) throw new Error(`Ingestion ${status}: ${failure ?? ''}`);
    return { status, versionId };
  };

  const approve = async (versionId: string, effectiveFrom: string) => {
    const approved = await administration.approveCorpusVersion({
      actor,
      versionId,
      effectiveFrom,
      note: 'Carga de prueba',
    });
    if (!approved.ok) throw new Error(approved.error);
  };

  return {
    actor,
    platform,
    administration,
    ingestionErrors,
    sourceOf,
    finished,
    add,
    load,
    approve,
  };
}
