import type { EntityRegulationRequestDto } from '@app/regulations/contracts';

type Requested = Pick<EntityRegulationRequestDto, 'kind' | 'articlePrefixes'>;

const kindNames: Record<Requested['kind'], string> = {
  include: 'Incluir la norma',
  change: 'Cambiar los artículos',
  remove: 'Quitar la norma',
};

export const requestText = ({ kind, articlePrefixes }: Requested): string =>
  articlePrefixes.length > 0
    ? `${kindNames[kind]}: ${articlePrefixes.join(', ')}`
    : kindNames[kind];
