import { readFile } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';
import type { FindingDrafter, FindingDraftRequest } from '@app/audits/application';
import { err, ok } from '@app/kernel/result';
import type { EvalCase } from './eval-case.ts';
import { findingProposalSchema } from './proposal-schema.ts';

const chunkSetKey = (chunkIds: readonly string[]) => [...chunkIds].sort().join('\n');

// The port carries no case id (the real drafter has none), so a request is matched to its case by
// the set of chunks it sends. Outputs live in <dir>/<caseId>.json.
export function createReplayFindingDrafter(
  dir: string,
  cases: readonly EvalCase[],
): FindingDrafter {
  const root = resolve(dir);
  const fileByChunks = new Map<string, string>();
  for (const c of cases) {
    const file = resolve(root, `${c.id}.json`);
    const path = relative(root, file);
    if (path.startsWith('..') || path.includes(sep)) {
      throw new Error(`Case id ${c.id} would read outside ${root}`);
    }
    fileByChunks.set(chunkSetKey(c.chunks.map((ch) => ch.chunkId)), file);
  }

  return {
    draft: async (request: FindingDraftRequest) => {
      const file = fileByChunks.get(chunkSetKey(request.chunks.map((ch) => ch.chunkId)));
      if (!file) return err('unavailable');
      let text: string;
      try {
        text = await readFile(file, 'utf8');
      } catch {
        return err('unavailable');
      }
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return err('invalid_output');
      }
      const parsed = findingProposalSchema.safeParse(raw);
      return parsed.success ? ok(parsed.data) : err('invalid_output');
    },
  };
}
