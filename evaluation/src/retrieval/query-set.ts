import { z } from 'zod';

const expectedArticleSchema = z.strictObject({
  document: z.string().min(1),
  article: z.string().min(1),
  literal: z.string().optional(),
  numeral: z.string().optional(),
});

// A section of an entity document, by the start of its path: "5. CONTENIDO › Actividad 8".
const expectedSectionSchema = z.strictObject({
  document: z.string().min(1),
  section: z.string().min(1),
});

const expectedCitationSchema = z.union([expectedArticleSchema, expectedSectionSchema]);

const evaluationQuerySchema = z
  .strictObject({
    id: z.string().min(1),
    type: z.enum(['exact', 'semantic', 'no-answer']),
    group: z.enum(['calibration', 'validation']),
    text: z.string().min(1),
    expected: z.array(expectedCitationSchema),
    reason: z.string().min(1),
  })
  .refine((q) => (q.type === 'no-answer') === (q.expected.length === 0), {
    error: 'a no-answer query expects nothing; any other expects at least one citation',
  });

export type EvaluationQuery = z.infer<typeof evaluationQuerySchema>;
export type ExpectedCitation = z.infer<typeof expectedCitationSchema>;

const querySetSchema = z
  .array(evaluationQuerySchema)
  .refine((queries) => new Set(queries.map((q) => q.id)).size === queries.length, {
    error: 'query ids must be unique',
  });

export function parseQuerySet(
  input: unknown,
): { ok: true; value: EvaluationQuery[] } | { ok: false; issues: string[] } {
  const parsed = querySetSchema.safeParse(input);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
}
