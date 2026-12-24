import type { EntityRepository } from './ports.ts';

// What another module needs to name the entities it already read, with no authorization of its
// own. An unknown one is missing from the answer.
export async function listEntityNames(
  deps: { entities: EntityRepository },
  input: { entityIds: readonly string[] },
): Promise<{ entityId: string; name: string }[]> {
  const names: { entityId: string; name: string }[] = [];
  // One at a time: a long list never takes every connection of the pool.
  for (const entityId of input.entityIds) {
    const name = await deps.entities.nameOf(entityId);
    if (name !== null) names.push({ entityId, name });
  }
  return names;
}
