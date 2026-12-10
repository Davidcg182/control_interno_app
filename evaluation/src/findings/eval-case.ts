import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type FindingDraftRequest,
  findingProposalOutcomes,
  findingTypes,
} from '@app/audits/application';
import { z } from 'zod';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// The id names the file of saved outputs, so it may not carry path separators.
const caseId = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const chunkSchema = z.strictObject({
  chunkId: z.string().min(1),
  alias: z.string().optional(),
  kind: z.enum(['evidence', 'regulation', 'procedure']),
  source: z.string().min(1),
  text: z.string().min(1),
  copiedFrom: z.string().optional(),
  origin: z
    .strictObject({
      file: z.string().min(1),
      page: z.number().int().positive().optional(),
      region: z.string().optional(),
      message: z.strictObject({ sender: z.string(), sentAt: z.string() }).optional(),
      ocrConfidence: z.number().min(0).max(1).optional(),
    })
    .optional(),
  validFrom: isoDate.optional(),
  validTo: isoDate.optional(),
});

// Each inner array is a group of alternatives: citing any one of them satisfies the group.
const citationGroups = z.array(z.array(z.string()).min(1)).optional();

const evalCaseSchema = z
  .strictObject({
    id: caseId,
    kind: z.enum(['case', 'probe']),
    title: z.string().min(1),
    auditDate: isoDate,
    audit: z.strictObject({
      entity: z.string().min(1),
      process: z.string().min(1),
      objective: z.string().min(1),
      scope: z.string().min(1),
      criteria: z.string().min(1),
    }),
    // Notes are optional in the app, so a case without them says so with null.
    notes: z.string().min(1).nullable(),
    selectedRegulations: z.array(z.string().min(1)),
    chunks: z.array(chunkSchema).min(1),
    expected: z.strictObject({
      outcome: z.enum(findingProposalOutcomes),
      findingTypes: z.array(z.enum(findingTypes)).min(1).optional(),
      mustCite: z.strictObject({
        condition: citationGroups,
        criterion: citationGroups,
        citations: citationGroups,
      }),
      forbiddenChunkIds: z.array(z.string()),
      // Patterns run on text without diacritics, case-insensitive.
      keyFacts: z.array(
        z.strictObject({ fact: z.string().min(1), anyOf: z.array(z.string().min(1)).min(1) }),
      ),
      // guard: false for claims that are negations themselves, which the denial guard would hide.
      forbiddenClaims: z.array(
        z.strictObject({
          claim: z.string().min(1),
          pattern: z.string().min(1),
          guard: z.boolean().optional(),
        }),
      ),
    }),
    // Metadata for whoever reviews the case; never sent to the drafter.
    traps: z.array(
      z.strictObject({
        id: z.string().regex(/^T\d+$/),
        description: z.string().min(1),
        chunkIds: z.array(z.string()).optional(),
        figure: z.string().optional(),
      }),
    ),
  })
  .superRefine((c, ctx) => {
    const ids = new Set<string>();
    c.chunks.forEach((chunk, i) => {
      if (ids.has(chunk.chunkId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['chunks', i, 'chunkId'],
          message: `duplicate chunk id ${chunk.chunkId}`,
        });
      }
      ids.add(chunk.chunkId);
    });
    const known = (id: string, path: (string | number)[]) => {
      if (!ids.has(id)) ctx.addIssue({ code: 'custom', path, message: `unknown chunk ${id}` });
    };
    for (const [field, groups] of Object.entries(c.expected.mustCite)) {
      groups?.forEach((group, g) => {
        group.forEach((id, k) => {
          known(id, ['expected', 'mustCite', field, g, k]);
        });
      });
    }
    c.expected.forbiddenChunkIds.forEach((id, k) => {
      known(id, ['expected', 'forbiddenChunkIds', k]);
    });
    const compiles = (pattern: string, path: (string | number)[]) => {
      try {
        new RegExp(pattern, 'iu');
      } catch {
        ctx.addIssue({ code: 'custom', path, message: `invalid pattern ${pattern}` });
      }
    };
    c.expected.keyFacts.forEach((fact, f) => {
      fact.anyOf.forEach((pattern, p) => {
        compiles(pattern, ['expected', 'keyFacts', f, 'anyOf', p]);
      });
    });
    c.expected.forbiddenClaims.forEach((claim, f) => {
      compiles(claim.pattern, ['expected', 'forbiddenClaims', f, 'pattern']);
    });
    if (c.expected.outcome === 'finding' && !c.expected.findingTypes) {
      ctx.addIssue({
        code: 'custom',
        path: ['expected', 'findingTypes'],
        message: 'required when the outcome is finding',
      });
    }
  });

export type EvalCase = z.infer<typeof evalCaseSchema>;
export type EvalCaseChunk = EvalCase['chunks'][number];

type Parsed<T> = { ok: true; value: T } | { ok: false; issues: string[] };

export function parseEvalCase(input: unknown): Parsed<EvalCase> {
  const parsed = evalCaseSchema.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
}

// File names are the case ids, so ids are unique within a directory.
export async function loadEvalCases(dir: string): Promise<Parsed<EvalCase[]>> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const cases: EvalCase[] = [];
  const issues: string[] = [];
  for (const file of files) {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(join(dir, file), 'utf8'));
    } catch (error) {
      issues.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const parsed = parseEvalCase(raw);
    if (!parsed.ok) {
      issues.push(...parsed.issues.map((i) => `${file}: ${i}`));
    } else if (`${parsed.value.id}.json` !== file) {
      issues.push(`${file}: the file name must be the case id (${parsed.value.id}.json)`);
    } else {
      cases.push(parsed.value);
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: cases };
}

export function toDraftRequest(c: EvalCase): FindingDraftRequest {
  const { process, objective, scope, criteria } = c.audit;
  return {
    auditDate: c.auditDate,
    audit: { process, objective, scope, criteria },
    notes: c.notes,
    chunks: c.chunks.map(({ chunkId, kind, source, text, validFrom, validTo }) => ({
      chunkId,
      kind,
      source,
      text,
      ...(validFrom ? { validFrom } : {}),
      ...(validTo ? { validTo } : {}),
    })),
  };
}
