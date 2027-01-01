import type { EntityRegulationRequestDto } from '@app/regulations/contracts';

export const requestStatusNames: Record<EntityRegulationRequestDto['status'], string> = {
  pending: 'Pendiente',
  fulfilled: 'Atendida',
  rejected: 'Rechazada',
  cancelled: 'Anulada',
};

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
