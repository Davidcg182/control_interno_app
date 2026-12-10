import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createDatabase, type Database } from '@app/database/client';
import {
  type CorpusSearchResult,
  describeNoSource,
  type EmbeddingModel,
  type SourceFetcher,
} from '@app/regulations/application';
import type { ObjectStorage } from '@app/storage/object-storage';
import { createS3ObjectStorage } from '@app/storage/s3';
import { composeCorpusOutbound, composeRegulations, corpusToday } from '../src/composition-root.ts';
import { loadRegulationsConfig } from '../src/config.ts';
import {
  keepAnsweredThreshold,
  meetsQualityBar,
  parseQuerySet,
  type QueryRun,
  validationMetrics,
} from './corpus-calibration.ts';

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
  'pnpm regulations:source:add --code LEY-87-1993 --title "Ley 87 de 1993" --kind law|decree --url <https url> [--prefixes 2.2.21.,2.2.22.] [--compiles-into DEC-1083-2015]',
  'pnpm regulations:ingest --code <code>',
  'pnpm regulations:watch',
  'pnpm regulations:candidates',
  'pnpm regulations:approve --version <uuid> --effective-from YYYY-MM-DD --by "<name>" --note "<why>"',
  'pnpm regulations:search --query "<text>" [--as-of YYYY-MM-DD] [--codes A,B] [--k 5]',
  'pnpm regulations:calibrate [--queries <file.json>] [--as-of YYYY-MM-DD] [--codes A,B]',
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
  k: { type: 'string' },
  queries: { type: 'string' },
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

const defaultQueries = new URL(
  '../../../evaluation/retrieval/corpus-queries.json',
  import.meta.url,
);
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

const compose = (deps: Deps, profile?: Parameters<typeof composeRegulations>[4]) =>
  composeRegulations(deps.db, deps.objectStorage, deps.embedder, deps.fetcher, profile);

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
    const lines = report.map((r) =>
      r.status === 'failed'
        ? `${r.code}: failed (${r.error}${r.failure ? `: ${r.failure}` : ''})`
        : `${r.code}: ${r.status === 'created' ? 'new candidate version' : 'unchanged'} (${r.versionId})`,
    );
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
          `${c.publisherUpdatedOn ? `, publisher updated ${c.publisherUpdatedOn}` : ''}: ` +
          `${String(c.articleCount)} articles, ${String(c.chunkCount)} chunks (${String(c.indexableCount)} indexable), ` +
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

  search: async (values, deps) => {
    const documentCodes = list(values.codes);
    const result = await compose(deps).searchCorpus({
      query: required(values, 'query'),
      asOf: values['as-of'] ?? (deps.today ?? corpusToday)(),
      ...(documentCodes ? { documentCodes } : {}),
      ...(values.k ? { k: Number(values.k) } : {}),
    });
    return result.ok ? { exitCode: 0, lines: searchLines(result.value) } : rejected(result.error);
  },

  calibrate: async (values, deps) => {
    const raw: unknown = JSON.parse(await readFile(values.queries ?? defaultQueries, 'utf8'));
    const parsed = parseQuerySet(raw);
    if (!parsed.ok)
      return { exitCode: 2, lines: ['Invalid query file:', ...parsed.issues.map((i) => `  ${i}`)] };
    const current = compose(deps).profile;
    // No threshold while measuring: "no source" here can only come from the reference reader.
    const open = compose(deps, {
      ...current,
      id: `${current.id}-uncalibrated`,
      minSimilarity: -Infinity,
    });
    const asOf = values['as-of'] ?? (deps.today ?? corpusToday)();
    const documentCodes = list(values.codes);
    const runs: QueryRun[] = [];
    for (const query of parsed.value) {
      const result = await open.searchCorpus({
        query: query.text,
        asOf,
        k: 5,
        ...(documentCodes ? { documentCodes } : {}),
      });
      if (!result.ok) return rejected(`${result.error} on ${query.id}`);
      const answer = result.value;
      runs.push(
        answer.outcome === 'no_source'
          ? { query, outcome: 'no_source', viaReference: false, bestSimilarity: null, hits: [] }
          : {
              query,
              outcome: 'source',
              viaReference: answer.results.some((h) => h.viaReference),
              bestSimilarity: Math.max(...answer.results.map((h) => h.similarity)),
              hits: answer.results.map((h) => ({
                documentCode: h.citation.documentCode,
                locator: h.citation.locator,
              })),
            },
      );
    }
    const threshold = keepAnsweredThreshold(runs);
    const m = validationMetrics(runs, threshold);
    const line = (label: string, s: typeof m.exact) =>
      `${label}: ${String(s.passed)}/${String(s.total)} (${String(s.rate)}%)` +
      (s.misses.length > 0 ? ` — misses: ${s.misses.join(', ')}` : '');
    const met = meetsQualityBar(m);
    return {
      exitCode: met ? 0 : 1,
      lines: [
        `Profile ${current.id}: model ${current.model}, ${String(current.dimensions)} dimensions, current threshold ${fixed(current.minSimilarity)}`,
        `Queries: ${String(runs.length)} (${String(runs.filter((r) => r.query.group === 'validation').length)} for validation), as of ${asOf}`,
        `Calibrated threshold (keep-answered): ${fixed(threshold)}`,
        line('Exact, first place', m.exact),
        line('Semantic, recall@5', m.semantic),
        line('No answer, rejected', m.noAnswer),
        `Margin: closest no-answer ${fixed(m.closestNoAnswer)}, weakest answered ${fixed(m.weakestAnswered)}`,
        met ? 'CA10 met' : 'CA10 NOT met',
      ],
    };
  },
};

// Exit codes: 0 done or unchanged; 1 rejected by a rule, a source failed or the quality bar was
// not met; 2 invalid arguments or query file.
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
