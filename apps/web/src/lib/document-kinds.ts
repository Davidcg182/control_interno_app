import type { EntityDocumentKindDto } from '@app/regulations/contracts';

export const documentKindNames: Record<EntityDocumentKindDto, string> = {
  procedure: 'Procedimiento',
  statute: 'Estatuto',
};
