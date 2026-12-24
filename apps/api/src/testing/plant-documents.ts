import type { Database } from '@app/database/client';
import { newId } from '@app/kernel/id';
import type { EmbeddingModel } from '@app/regulations/application';
import type { ObjectStorage } from '@app/storage/object-storage';
import { composeEntityDocuments, composePlatform, noMail } from '../composition-root.ts';

type Documents = ReturnType<typeof composeEntityDocuments>;
type Registration = Parameters<Documents['registerEntityDocument']>[0];

// A new entity with its head of control, and its documents as that head registers them.
export async function documentPlanter(deps: {
  db: Database;
  objectStorage: ObjectStorage;
  embedder: EmbeddingModel;
}) {
  const platform = composePlatform(deps.db, noMail);
  const provisioned = await platform.provisionEntity({ name: `Entidad ${newId()}` });
  if (!provisioned.ok) throw new Error(provisioned.error);
  const { entityId } = provisioned.value;
  const roleId = await platform.roleIdByName({ entityId, name: 'Jefe de Control' });
  const identity = { issuer: 'https://idp.test/realms/control-interno', subject: newId() };
  const user = await platform.registerUser({
    entityId,
    displayName: 'Jefa de prueba',
    ...identity,
    roleId: roleId ?? '',
  });
  if (!user.ok) throw new Error(user.error);
  const resolved = await platform.resolveActor(identity);
  if (!resolved.ok) throw new Error(resolved.error);
  const actor = resolved.value;
  const documents = composeEntityDocuments(deps.db, platform, deps);

  const register = async (
    document: Omit<Registration, 'actor' | 'versionId' | 'note' | 'signal' | 'sourceFile'>,
  ) => {
    const registered = await documents.registerEntityDocument({
      actor,
      versionId: newId(),
      note: 'Carga de prueba',
      sourceFile: `${document.code}.pdf`,
      signal: new AbortController().signal,
      ...document,
    });
    if (!registered.ok) throw new Error(registered.error);
    return registered.value;
  };
  return { actor, entityId, documents, register };
}
