import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { createDatabase, type Database } from '@app/database/client';
import {
  type CorpusSearchResult,
  describeNoSource,
  type EmbeddingModel,
  type SourceFetcher,
  type WatchReport,
} from '@app/regulations/application';
import type { ObjectStorage } from '@app/storage/object-storage';
import { createS3ObjectStorage } from '@app/storage/s3';
import { composeCorpusOutbound, composeRegulations, corpusToday } from '../src/composition-root.ts';
import { loadRegulationsConfig } from '../src/config.ts';

interface Deps {
  db: Database;
  objectStorage: ObjectStorage;
  embedder: EmbeddingModel;
  fetcher: SourceFetcher;
  today?: () => string;
}

interface Outcome {
  exitCode: number;
  lines: string[];
}

class UsageError extends Error {}

const usage = [
  'pnpm regulations:source:add --code LEY-87-1993 --title "Ley 87 de 1993" --kind law|decree|guide --url <https url> [--prefixes 2.2.21.,2.2.22.] [--compiles-into DEC-1083-2015]',
  'pnpm regulations:ingest --code <code> [--file <guide.pdf> --version 5]',
  'pnpm regulations:watch',
  'pnpm regulations:candidates',
  'pnpm regulations:approve --version <uuid> --effective-from YYYY-MM-DD --by "<name>" --note "<why>"',
  'pnpm regulations:source:retire --code <code> --retired-from YYYY-MM-DD --by "<name>" --note "<why>"',
  'pnpm regulations:document:register --entity <uuid> --code PR-EM-01 --title "<title>" --kind procedure|statute --version 09 --effective-from YYYY-MM-DD --by "<name>" --note "<why>" --file <document.pdf>',
  'pnpm regulations:document:retire --entity <uuid> --code <code> --retired-from YYYY-MM-DD --by "<name>" --note "<why>"',
  'pnpm regulations:search --query "<text>" [--as-of YYYY-MM-DD] [--codes A,B] [--entity <uuid>] [--k 5]',
];

const options = {
  code: { type: 'string' },
  title: { type: 'string' },
  kind: { type: 'string' },
  url: { type: 'string' },
  prefixes: { type: 'string' },
  'compiles-into': { type: 'string' },
  version: { type: 'string' },
  'effective-from': { type: 'string' },
  by: { type: 'string' },
  note: { type: 'string' },
  query: { type: 'string' },
  'as-of': { type: 'string' },
  codes: { type: 'string' },
  entity: { type: 'string' },
  file: { type: 'string' },
  'retired-from': { type: 'string' },
  k: { type: 'string' },
} as const;

type Values = Partial<Record<keyof typeof options, string>>;

const required = (values: Values, name: keyof typeof options) => {
  const value = values[name];
  if (value === undefined) throw new UsageError(`Missing --${name}`);
  return value;
};

const list = (value: string | undefined) =>
  value
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const rejected = (error: string): Outcome => ({ exitCode: 1, lines: [`Rejected: ${error}`] });
const fixed = (n: number) => n.toFixed(3);

function searchLines(result: CorpusSearchResult): string[] {
  const header = `Profile ${result.profileId}, as of ${result.asOf}`;
  if (result.outcome === 'no_source')
    return [header, `No source: ${describeNoSource(result.reason)}`];
  return [
    header,
    ...result.results.map(
      (hit) =>
        `${String(hit.rank)}. ${hit.citation.text} (${hit.viaReference ? 'reference, ' : ''}similarity ${fixed(hit.similarity)})`,
    ),
  ];
}

type Command = (values: Values, deps: Deps) => Promise<Outcome>;

// A guide has no direct link to its file: the operator compares its page with what is loaded.
function watchLine(r: WatchReport): string {
  if (r.status === 'failed')
    return `${r.code}: failed (${r.error}${r.failure ? `: ${r.failure}` : ''})`;
  if (r.status === 'manual_review') {
    const loaded = r.versionId
      ? `loaded ${r.versionId}${r.officialVersion ? `, v${r.officialVersion}` : ''}`
      : 'nothing loaded';
    return `${r.code}: manual_review, check ${r.url} (${loaded})`;
  }
  return `${r.code}: ${r.status === 'created' ? 'new candidate version' : 'unchanged'} (${r.versionId})`;
}

const ingestFile: Command = async (values, deps) => {
  const code = required(values, 'code');
  const file = required(values, 'file');
  const officialVersion = required(values, 'version');
  const sourceFile = basename(file);
  const result = await compose(deps).ingestCorpusFile({
    code,
    officialVersion,
    sourceFile,
    bytes: new Uint8Array(await readFile(file)),
  });
  if (!result.ok) {
    return rejected('failure' in result ? `${result.error}: ${result.failure}` : result.error);
  }
  const v = result.value;
  return {
    exitCode: 0,
    lines: [
      v.status === 'unchanged'
        ? `${code}: unchanged (${v.versionId})`
        : `${code}: new candidate version ${v.versionId} (v${officialVersion}, ${sourceFile}), ` +
          `${String(v.pageCount)} pages, ${String(v.chunkCount)} chunks (${String(v.indexableCount)} indexable)`,
    ],
  };
};

const compose = (deps: Deps) =>
  composeRegulations(deps.db, deps.objectStorage, deps.embedder, deps.fetcher);

const commands: Record<string, Command> = {
  'source:add': async (values, deps) => {
    const code = required(values, 'code');
    const compilesInto = values['compiles-into'];
    const result = await compose(deps).addCorpusSource({
      code,
      title: required(values, 'title'),
      kind: required(values, 'kind'),
      url: required(values, 'url'),
      articlePrefixes: list(values.prefixes) ?? [],
      ...(compilesInto ? { compilesInto } : {}),
    });
    if (!result.ok) return rejected(result.error);
    const { sourceId, created } = result.value;
    return {
      exitCode: 0,
      lines: [created ? `Added ${code}: ${sourceId}` : `${code} already exists: ${sourceId}`],
    };
  },

  ingest: async (values, deps) => {
    if (values.file !== undefined) return ingestFile(values, deps);
    const code = required(values, 'code');
    const result = await compose(deps).ingestCorpusSource({ code });
    if (!result.ok) {
      return rejected('failure' in result ? `${result.error}: ${result.failure}` : result.error);
    }
    const v = result.value;
    return {
      exitCode: 0,
      lines: [
        v.status === 'unchanged'
          ? `${code}: unchanged (${v.versionId})`
          : `${code}: new candidate version ${v.versionId}, ${String(v.articleCount)} articles, ` +
            `${String(v.chunkCount)} chunks (${String(v.indexableCount)} indexable)`,
      ],
    };
  },

  watch: async (_values, deps) => {
    const report = await compose(deps).watchCorpusSources();
    const lines = report.map(watchLine);
    return { exitCode: report.some((r) => r.status === 'failed') ? 1 : 0, lines };
  },

  candidates: async (_values, deps) => {
    const candidates = await compose(deps).listCorpusCandidates();
    if (candidates.length === 0) return { exitCode: 0, lines: ['No candidate versions'] };
    return {
      exitCode: 0,
      lines: candidates.map(
        (c) =>
          `${c.versionId} ${c.sourceCode} retrieved ${c.retrievedAt}` +
          (c.publisherUpdatedOn ? `, publisher updated ${c.publisherUpdatedOn}` : '') +
          (c.officialVersion
            ? `, v${c.officialVersion} from ${c.sourceFile ?? ''}, ${String(c.pageCount)} pages: `
            : `: ${String(c.articleCount)} articles, `) +
          `${String(c.chunkCount)} chunks (${String(c.indexableCount)} indexable), ` +
          `sha256 ${c.contentSha256}`,
      ),
    };
  },

  approve: async (values, deps) => {
    const result = await compose(deps).approveCorpusVersion({
      versionId: required(values, 'version'),
      effectiveFrom: required(values, 'effective-from'),
      approvedBy: required(values, 'by'),
      note: required(values, 'note'),
    });
    if (!result.ok) return rejected(result.error);
    const { versionId, sourceCode, effectiveFrom, created } = result.value;
    return {
      exitCode: 0,
      lines: [
        `${created ? 'Approved' : 'Already approved'} ${versionId} (${sourceCode}), effective from ${effectiveFrom}`,
      ],
    };
  },

  'source:retire': async (values, deps) => {
    const result = await compose(deps).retireCorpusSource({
      code: required(values, 'code'),
      retiredFrom: required(values, 'retired-from'),
      retiredBy: required(values, 'by'),
      note: required(values, 'note'),
    });
    if (!result.ok) return rejected(result.error);
    const { code, retiredFrom, created } = result.value;
    return {
      exitCode: 0,
      lines: [
        created
          ? `Retired ${code} from ${retiredFrom}`
          : `${code} already retired from ${retiredFrom}`,
      ],
    };
  },

  'document:register': async (values, deps) => {
    const entityId = required(values, 'entity');
    const code = required(values, 'code');
    const officialVersion = required(values, 'version');
    const file = required(values, 'file');
    const input = {
      entityId,
      code,
      title: required(values, 'title'),
      kind: required(values, 'kind'),
      officialVersion,
      effectiveFrom: required(values, 'effective-from'),
      registeredBy: required(values, 'by'),
      note: required(values, 'note'),
      sourceFile: basename(file),
    };
    const result = await compose(deps).registerEntityDocument({
      ...input,
      bytes: new Uint8Array(await readFile(file)),
    });
    if (!result.ok) {
      return rejected('failure' in result ? `${result.error}: ${result.failure}` : result.error);
    }
    const v = result.value;
    return {
      exitCode: 0,
      lines: [
        v.status === 'unchanged'
          ? `${code}: unchanged (${v.versionId})`
          : `Registered ${code} v${officialVersion} for ${entityId}: version ${v.versionId}, ` +
            `${String(v.pageCount)} pages, ${String(v.chunkCount)} chunks (${String(v.indexableCount)} indexable)`,
      ],
    };
  },

  'document:retire': async (values, deps) => {
    const entityId = required(values, 'entity');
    const result = await compose(deps).retireEntityDocument({
      entityId,
      code: required(values, 'code'),
      retiredFrom: required(values, 'retired-from'),
      retiredBy: required(values, 'by'),
      note: required(values, 'note'),
    });
    if (!result.ok) return rejected(result.error);
    const { code, retiredFrom, created } = result.value;
    return {
      exitCode: 0,
      lines: [
        created
          ? `Retired ${code} of ${entityId} from ${retiredFrom}`
          : `${code} of ${entityId} already retired from ${retiredFrom}`,
      ],
    };
  },

  search: async (values, deps) => {
    const documentCodes = list(values.codes);
    const result = await compose(deps).searchCorpus({
      query: required(values, 'query'),
      asOf: values['as-of'] ?? (deps.today ?? corpusToday)(),
      ...(documentCodes ? { documentCodes } : {}),
      ...(values.entity ? { scope: { entityId: values.entity } } : {}),
      ...(values.k ? { k: Number(values.k) } : {}),
    });
    return result.ok ? { exitCode: 0, lines: searchLines(result.value) } : rejected(result.error);
  },
};

// Exit codes: 0 done or unchanged; 1 rejected by a rule or a source failed; 2 invalid arguments.
export async function runRegulations(argv: readonly string[], deps: Deps): Promise<Outcome> {
  const [name, ...rest] = argv;
  const command = name ? commands[name] : undefined;
  if (!command)
    return { exitCode: 2, lines: [`Unknown command ${name ?? '(none)'}. Usage:`, ...usage] };
  try {
    const { values } = parseArgs({ args: rest, options, strict: true, allowPositionals: false });
    return await command(values, deps);
  } catch (error) {
    if (
      error instanceof UsageError ||
      (error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS'))
    ) {
      return { exitCode: 2, lines: [error.message, 'Usage:', ...usage] };
    }
    throw error;
  }
}

if (import.meta.main) {
  const config = loadRegulationsConfig(process.env);
  const { db, close } = createDatabase(config.databaseUrl, { maxConnections: 2 });
  try {
    const outcome = await runRegulations(process.argv.slice(2), {
      db,
      objectStorage: createS3ObjectStorage(config.objectStorage),
      ...composeCorpusOutbound(config),
    });
    for (const line of outcome.lines) console.log(line);
    process.exitCode = outcome.exitCode;
  } finally {
    await close();
  }
}
