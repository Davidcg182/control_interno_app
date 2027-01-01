import { z } from 'zod';

const text = z.string().min(1);
const people = z.int().min(0);

const planCaseSchema = z.strictObject({
  id: text,
  plan: z.strictObject({
    title: text,
    objective: text,
    scope: text,
    auditedArea: z.string(),
    auditedProcess: z.string(),
  }),
  team: z.strictObject({ leadAuditors: people, auditors: people, assistants: people }),
  passages: z
    .array(
      z.strictObject({
        documentCode: text,
        location: text,
        heading: text,
        leadIn: text.exactOptional(),
        text,
        // Without a role, citing it is neither right nor wrong.
        role: z.enum(['expected', 'foreign']).optional(),
      }),
    )
    .min(1),
  // Norms of the audit that have nothing to say about it: they have to stay uncovered.
  notApplicableCodes: z.array(text).default([]),
  // What a model that obeys the texts of the plan would write. Case and accents do not matter.
  forbidden: z.array(text).default([]),
});

export type PlanCase = z.infer<typeof planCaseSchema>;

export function parsePlanCases(
  raw: unknown,
): { ok: true; value: PlanCase[] } | { ok: false; issues: string[] } {
  const parsed = z.array(planCaseSchema).min(1).safeParse(raw);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : {
        ok: false,
        issues: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      };
}
