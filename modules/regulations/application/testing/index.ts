export {
  createInMemoryRegulations,
  type InMemoryRegulations,
  regulationText,
  sha256Of,
  wordVector,
} from './in-memory-regulations.ts';
export { testOperator } from './operator-fixture.ts';
export { plantHead, plantRequests } from './request-fixture.ts';
export { describeRegulationsEntityNamesContract } from './regulations-entity-names-contract.ts';
export { describeRegulationsActivityLogContract } from './regulations-activity-log-contract.ts';
export { plantCandidates, testSources } from './corpus-fixture.ts';
export {
  documentActions,
  layoutBytes,
  procedureLines,
  statuteLines,
  testDocuments,
} from './entity-document-fixture.ts';
export { guideFindingsSection, guideLines, testGuide, testGuideFile } from './guide-fixture.ts';
