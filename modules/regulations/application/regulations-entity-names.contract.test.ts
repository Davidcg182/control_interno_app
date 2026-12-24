import {
  createInMemoryRegulations,
  describeRegulationsEntityNamesContract,
} from './testing/index.ts';

describeRegulationsEntityNamesContract('in-memory fake', () => {
  const regulations = createInMemoryRegulations();
  return {
    entityNames: regulations.deps.entityNames,
    plantEntity: (name) => Promise.resolve(regulations.plantEntity(name)),
  };
});
