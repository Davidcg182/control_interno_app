import { newId } from '@app/kernel/id';
import type { RegulationsActor } from '../actor.ts';
import { approveCorpusVersion } from '../approve-corpus-version.ts';
import {
  createRegulationRequest,
  type CreateRegulationRequestInput,
  type RequestedChange,
} from '../create-regulation-request.ts';
import { ingestCorpusFile } from '../ingest-corpus-file.ts';
import { addCorpusSource } from '../add-corpus-source.ts';
import { plantCandidates, testSources } from './corpus-fixture.ts';
import { guideLines, testGuide, testGuideFile } from './guide-fixture.ts';
import { type InMemoryRegulations, regulationText } from './in-memory-regulations.ts';
import { layoutBytes } from './entity-document-fixture.ts';
import { testOperator } from './operator-fixture.ts';

export const plantHead = (regulations: InMemoryRegulations): RegulationsActor => ({
  ...regulations.plantUser(newId()),
  displayName: 'Marta Jefe',
  capabilities: [
    'regulations:access',
    'regulations:request:create',
    'regulations:request:read',
    'regulations:document:read',
    'regulations:document:register',
    'regulations:document:retire',
    'regulations:document:annul',
  ],
  modules: ['regulations'],
});

// A law and a guide in force, a decree still a candidate, and the head of one entity.
export async function plantRequests() {
  const { regulations, versions } = await plantCandidates({
    ley87: regulationText({ '5': ['Campo.'], '12': ['Funciones.'] }),
    dec1083: regulationText({ '2.2.21.4.9': ['Informes.'] }),
  });
  await addCorpusSource(regulations.deps, {
    actor: testOperator,
    sourceId: newId(),
    ...testGuide,
  });
  const guide = await ingestCorpusFile(regulations.deps, {
    code: testGuide.code,
    ...testGuideFile,
    bytes: layoutBytes(guideLines, 114),
  });
  if (!guide.ok) throw new Error(guide.error);
  const approve = async (versionId: string | undefined, effectiveFrom: string) => {
    const approved = await approveCorpusVersion(regulations.deps, {
      actor: testOperator,
      versionId: versionId ?? '',
      effectiveFrom,
      note: 'Carga inicial',
    });
    if (!approved.ok) throw new Error(approved.error);
  };
  await approve(versions['ley87'], '2026-12-09');
  await approve(guide.value.versionId, '2026-12-08');
  regulations.store.activityEntries.length = 0;

  const deps = { ...regulations.deps, today: () => '2026-12-09' };
  const head = plantHead(regulations);
  const change: RequestedChange = {
    kind: 'change',
    code: testSources.ley87.code,
    articlePrefixes: ['5', '12'],
  };
  const request = (overrides: Partial<CreateRegulationRequestInput> = {}) =>
    createRegulationRequest(deps, {
      actor: head,
      requestId: newId(),
      requested: change,
      reason: 'Auditoría de Talento Humano',
      ...overrides,
    });
  const plantRequest = async (overrides: Partial<CreateRegulationRequestInput> = {}) => {
    const created = await request(overrides);
    if (!created.ok) throw new Error(created.error);
    return created.value.requestId;
  };
  return { regulations, deps, head, change, request, plantRequest, approve, versions };
}
