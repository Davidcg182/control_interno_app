import { isUuid } from '@app/kernel/id';
import { err, ok, type Result } from '@app/kernel/result';
import { checkRetirement, type RetirementError } from '../domain/retirement.ts';
import type { EntityDocumentRepository } from './ports.ts';

export interface RetireEntityDocumentInput {
  entityId: string;
  code: string;
  retiredFrom: string;
  retiredBy: string;
  note: string;
}

export async function retireEntityDocument(
  deps: { documents: EntityDocumentRepository },
  input: RetireEntityDocumentInput,
): Promise<
  Result<
    { code: string; retiredFrom: string; created: boolean },
    RetirementError | 'document_not_found'
  >
> {
  const { entityId } = input;
  const document = isUuid(entityId)
    ? await deps.documents.findDocument(entityId, input.code)
    : null;
  if (!document) return err('document_not_found');
  const checked = checkRetirement(
    await deps.documents.listVersions(entityId, document.id),
    await deps.documents.listRetirements(entityId, document.id),
    {
      sourceId: document.id,
      retiredFrom: input.retiredFrom,
      retiredBy: input.retiredBy,
      note: input.note,
    },
  );
  if (!checked.ok) return checked;
  const { status, retirement } = checked.value;
  if (status === 'new') await deps.documents.saveRetirement({ ...retirement, entityId });
  return ok({
    code: document.code,
    retiredFrom: retirement.retiredFrom,
    created: status === 'new',
  });
}
