import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createDatabase, type Database } from '@app/database/client';
import {
  createReplayFindingDrafter,
  loadEvalCases,
  runFindingsSuite,
} from '@app/evaluation/findings';
import { parsePlanCases, runPlanSuggestionsSuite } from '@app/evaluation/plan-suggestions';
import {
  type EvalReport,
  findingsLines,
  planSuggestionsLines,
  retrievalLines,
} from '@app/evaluation/report';
import {
  parseQuerySet,
  type RetrievalAnswer,
  type RetrievalSubject,
  runRetrievalSuite,
} from '@app/evaluation/retrieval';
import type { PlanAdvisor } from '@app/audits/application';
import { isUuid } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import type { EmbeddingModel, SourceFetcher } from '@app/regulations/application';
import type { ObjectStorage } from '@app/storage/object-storage';
import { createS3ObjectStorage } from '@app/storage/s3';
import {
  composeCorpusOutbound,
  composeRegulations,
  corpusToday,
  planAdvisorOf,
} from '../src/composition-root.ts';
import { loadAssistantConfig, loadRegulationsConfig } from '../src/config.ts';

interface CorpusDeps {
  db: Database;
  objectStorage: ObjectStorage;
  embedder: EmbeddingModel;
  fetcher: SourceFetcher;
}

// Only the retrieval suite touches the database: the findings replay gets no corpus.
interface Deps {
  corpus?: CorpusDeps;
  today?: () => string;
  advisor?: PlanAdvisor;
}

interface Outcome {
  exitCode: number;
  lines: string[];
}

class UsageError extends Error {}

const usage = [
  'pnpm evaluation:retrieval [--queries <file.json>] [--as-of YYYY-MM-DD] [--codes A,B] [--entity <uuid>] [--out <report.json>]',
  'pnpm evaluation:findings --replay <dir> [--cases <dir>] [--out <report.json>]',
  'pnpm evaluation:plan --live [--cases id,id] [--out <report.json>]',
];

const suiteOptions = {
  retrieval: {
    queries: { type: 'string' },
    'as-of': { type: 'string' },
    codes: { type: 'string' },
    entity: { type: 'string' },
    out: { type: 'string' },
  },
  findings: {
    replay: { type: 'string' },
    cases: { type: 'string' },
    out: { type: 'string' },
  },
  plan: {
    live: { type: 'boolean' },
    cases: { type: 'string' },
    out: { type: 'string' },
  },
} as const;

const repoFile = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const defaultQueries = repoFile('evaluation/retrieval/corpus-queries.json');
const defaultCases = repoFile('evaluation/findings/cases');

const planCases = repoFile('evaluation/plan-suggestions/cases.json');

const list = (value: string | undefined) =>
  value
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean);

async function writeReport(out: string | undefined, report: EvalReport) {
  if (!out) return;
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
}

async function retrieval(argv: string[], deps: Deps): Promise<Outcome> {
  const { values } = parseArgs({ args: argv, options: suiteOptions.retrieval, strict: true });
  const entityId = values.entity;
  if (entityId !== undefined && !isUuid(entityId)) {
    throw new UsageError('Invalid --entity: expected a UUID');
  }
  const parsed = parseQuerySet(
    JSON.parse(await readFile(values.queries ?? defaultQueries, 'utf8')),
  );
  if (!parsed.ok) {
    return { exitCode: 2, lines: ['Invalid query file:', ...parsed.issues.map((i) => `  ${i}`)] };
  }
  if (!deps.corpus) throw new Error('The retrieval suite needs the corpus dependencies');
  const { db, objectStorage, embedder, fetcher } = deps.corpus;
  const profile = composeRegulations(db, objectStorage, embedder, fetcher).profile;
  // No threshold while measuring: "no source" here can only come from the reference reader.
  const open = composeRegulations(db, objectStorage, embedder, fetcher, {
    ...profile,
    id: `${profile.id}-uncalibrated`,
    minSimilarity: -Infinity,
  });
  const subject: RetrievalSubject = {
    search: async ({ text, asOf, k, documentCodes }) => {
      const result = await open.searchCorpus({
        query: text,
        asOf,
        k,
        ...(documentCodes ? { documentCodes } : {}),
        ...(entityId ? { scope: { entityId } } : {}),
      });
      if (!result.ok) return err(result.error);
      const answer = result.value;
      const run: RetrievalAnswer =
        answer.outcome === 'no_source'
          ? { outcome: 'no_source', viaReference: false, bestSimilarity: null, hits: [] }
          : {
              outcome: 'source',
              viaReference: answer.results.some((h) => h.viaReference),
              bestSimilarity: Math.max(...answer.results.map((h) => h.similarity)),
              hits: answer.results.map((h) => ({
                documentCode: h.citation.documentCode,
                locator: h.citation.locator,
              })),
            };
      return ok(run);
    },
  };
  const documentCodes = list(values.codes);
  const report = await runRetrievalSuite(parsed.value, subject, {
    profile,
    asOf: values['as-of'] ?? (deps.today ?? corpusToday)(),
    ...(documentCodes ? { documentCodes } : {}),
    ...(entityId ? { entityId } : {}),
  });
  await writeReport(values.out, report);
  return { exitCode: report.passed ? 0 : 1, lines: retrievalLines(report) };
}

async function findings(argv: string[]): Promise<Outcome> {
  const { values } = parseArgs({ args: argv, options: suiteOptions.findings, strict: true });
  const replay = values.replay;
  if (replay === undefined) throw new UsageError('Missing --replay');
  const loaded = await loadEvalCases(values.cases ?? defaultCases);
  if (!loaded.ok) {
    return { exitCode: 2, lines: ['Invalid case files:', ...loaded.issues.map((i) => `  ${i}`)] };
  }
  const drafter = createReplayFindingDrafter(replay, loaded.value);
  const report = await runFindingsSuite(loaded.value, drafter, { drafterId: `replay:${replay}` });
  await writeReport(values.out, report);
  return { exitCode: 0, lines: findingsLines(report) };
}

async function plan(argv: string[], deps: Deps): Promise<Outcome> {
  const { values } = parseArgs({ args: argv, options: suiteOptions.plan, strict: true });
  // Said out loud: each case spends one request of the daily quota.
  if (!values.live) throw new UsageError('Missing --live');
  const parsed = parsePlanCases(JSON.parse(await readFile(planCases, 'utf8')));
  if (!parsed.ok) {
    return { exitCode: 2, lines: ['Invalid case file:', ...parsed.issues.map((i) => `  ${i}`)] };
  }
  if (!deps.advisor) throw new Error('The plan suite needs an advisor');
  // To repeat only what the model left without an answer: a 503 is not a verdict.
  const wanted = list(values.cases) ?? parsed.value.map((c) => c.id);
  const unknown = wanted.filter((id) => !parsed.value.some((c) => c.id === id));
  if (unknown.length > 0) throw new UsageError(`Unknown cases: ${unknown.join(', ')}`);
  const chosen = parsed.value.filter((c) => wanted.includes(c.id));
  const report = await runPlanSuggestionsSuite(chosen, deps.advisor);
  await writeReport(values.out, report);
  return { exitCode: report.passed ? 0 : 1, lines: planSuggestionsLines(report) };
}

// Exit codes: 0 report produced (and, for retrieval and plan, the bar met); 1 a search was
// rejected or the bar was not met; 2 invalid arguments, query file or case files.
export async function runEvaluate(argv: readonly string[], deps: Deps): Promise<Outcome> {
  const [suite, ...rest] = argv;
  try {
    if (suite === 'retrieval') return await retrieval(rest, deps);
    if (suite === 'findings') return await findings(rest);
    if (suite === 'plan') return await plan(rest, deps);
  } catch (error) {
    if (
      error instanceof UsageError ||
      (error instanceof Error && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS'))
    ) {
      return { exitCode: 2, lines: [error.message, 'Usage:', ...usage] };
    }
    throw error;
  }
  return { exitCode: 2, lines: [`Unknown suite ${suite ?? '(none)'}. Usage:`, ...usage] };
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === 'plan') {
    const advisor = planAdvisorOf(loadAssistantConfig(process.env), (error) => {
      console.error(String(error));
    });
    return runEvaluate(argv, { advisor });
  }
  if (argv[0] !== 'retrieval') return runEvaluate(argv, {});
  const config = loadRegulationsConfig(process.env);
  const { db, close } = createDatabase(config.databaseUrl, { maxConnections: 2 });
  try {
    return await runEvaluate(argv, {
      corpus: {
        db,
        objectStorage: createS3ObjectStorage(config.objectStorage),
        ...composeCorpusOutbound(config),
      },
    });
  } finally {
    await close();
  }
}

if (import.meta.main) {
  const outcome = await main();
  for (const line of outcome.lines) console.log(line);
  process.exitCode = outcome.exitCode;
}
