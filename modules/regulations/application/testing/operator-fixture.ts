import type { RegulationsActor } from '../actor.ts';

export const testOperator: RegulationsActor = {
  userId: '0190f3c1-0000-7000-8000-0000000000aa',
  entityId: '00000000-0000-7000-8000-0000000000ff',
  displayName: 'Olga Operadora',
  capabilities: [
    'regulations:access',
    'regulations:source:read',
    'regulations:source:create',
    'regulations:source:retire',
    'regulations:source:reactivate',
    'regulations:version:ingest',
    'regulations:version:approve',
    'regulations:version:dismiss',
    'regulations:request:resolve',
  ],
  modules: ['regulations'],
};
