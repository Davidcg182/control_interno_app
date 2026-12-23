import { newId } from '@app/kernel/id';
import { addCorpusSource } from '../add-corpus-source.ts';
import { ingestCorpusSource } from '../ingest-corpus-source.ts';
import type { RegulationText } from '../../domain/regulation-text.ts';
import { testOperator } from './operator-fixture.ts';
import { createInMemoryRegulations, type InMemoryRegulations } from './in-memory-regulations.ts';

const normogram = 'https://cancilleria.gov.co/sites/default/files/Normograma/docs';

export const testSources = {
  ley87: {
    code: 'LEY-87-1993',
    title: 'Ley 87 de 1993',
    kind: 'law',
    url: `${normogram}/ley_0087_1993.htm`,
  },
  dec1083: {
    code: 'DEC-1083-2015',
    title: 'Decreto 1083 de 2015',
    kind: 'decree',
    url: `${normogram}/decreto_1083_2015.htm`,
    articlePrefixes: ['2.2.21.', '2.2.22.', '2.2.23.'],
  },
  dec648: {
    code: 'DEC-648-2017',
    title: 'Decreto 648 de 2017',
    kind: 'decree',
    url: `${normogram}/decreto_0648_2017.htm`,
    compilesInto: 'DEC-1083-2015',
  },
} as const;

type TestSource = keyof typeof testSources;

// Adds the sources and ingests each text as a candidate; returns the version ids.
export async function plantCandidates(
  texts: Partial<Record<TestSource, RegulationText>>,
  regulations: InMemoryRegulations = createInMemoryRegulations(),
): Promise<{ regulations: InMemoryRegulations; versions: Record<string, string> }> {
  const versions: Record<string, string> = {};
  for (const name of Object.keys(testSources) as TestSource[]) {
    const source = testSources[name];
    const added = await addCorpusSource(regulations.deps, {
      actor: testOperator,
      sourceId: newId(),
      ...source,
    });
    if (!added.ok) throw new Error(added.error);
    const text = texts[name];
    if (!text) continue;
    regulations.serve(source.url, text);
    const ingested = await ingestCorpusSource(regulations.deps, { code: source.code });
    if (!ingested.ok) throw new Error(ingested.error);
    versions[name] = ingested.value.versionId;
  }
  return { regulations, versions };
}
