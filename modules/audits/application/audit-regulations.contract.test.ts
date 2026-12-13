import { describeAuditRegulationsContract } from './testing/audit-regulations-contract.ts';
import {
  createInMemoryAuditRegulations,
  inMemoryRegulationsFixture,
} from './testing/in-memory-audits.ts';

describeAuditRegulationsContract('in-memory fake', () => ({
  regulations: createInMemoryAuditRegulations().regulations,
  fixture: inMemoryRegulationsFixture,
}));
