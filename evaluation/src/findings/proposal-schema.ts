import { type FindingProposal, findingTypes } from '@app/audits/application';
import { z } from 'zod';

const citation = z.strictObject({ chunkId: z.string().min(1), quote: z.string().min(1) });
const section = z.strictObject({ text: z.string().min(1), citations: z.array(citation).min(1) });

export const findingProposalSchema: z.ZodType<FindingProposal> = z.discriminatedUnion('outcome', [
  z.strictObject({
    outcome: z.literal('finding'),
    title: z.string().min(1),
    findingType: z.enum(findingTypes),
    condition: section,
    criterion: section,
    cause: z.string().min(1).exactOptional(),
    effect: z.string().min(1).exactOptional(),
  }),
  z.strictObject({
    outcome: z.literal('no_finding'),
    reason: z.string().min(1),
    citations: z.array(citation),
  }),
  z.strictObject({
    outcome: z.literal('no_source'),
    missingFact: z.string().min(1),
    reason: z.string().min(1),
    citations: z.array(citation),
  }),
]);
