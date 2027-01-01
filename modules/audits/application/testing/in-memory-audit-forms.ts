import { newId } from '@app/kernel/id';
import { err, ok } from '@app/kernel/result';
import type { AuditFormInUse, AuditFormRequest, AuditForms } from '../ports.ts';

export interface PlantedFormVersion {
  id: string;
  entityId: string;
  code: string;
  formVersion: string;
  effectiveFrom: string;
  signatureFields: string[];
  annulled: boolean;
}

export interface InMemoryAuditForms {
  forms: AuditForms;
  store: {
    versions: PlantedFormVersion[];
    rendered: Parameters<AuditForms['render']>[0][];
    failure: 'busy' | 'failed' | 'pdf_unavailable' | undefined;
  };
  plantVersion: (
    version: Omit<PlantedFormVersion, 'id' | 'annulled' | 'signatureFields'> & {
      signatureFields?: string[];
    },
  ) => string;
  annulVersion: (versionId: string) => void;
}

const bothBoxes = ['leadAuditorSignature', 'processOwnerSignature'];

// Answers like the forms of the platform: the pinned version while it lives, then the one in force
// when the audit was created, then today's, then the provisional design. The "document" is its data.
export function createInMemoryAuditForms(today: () => string): InMemoryAuditForms {
  const store: InMemoryAuditForms['store'] = { versions: [], rendered: [], failure: undefined };

  const inUse = (request: AuditFormRequest): AuditFormInUse => {
    const live = store.versions
      .filter((v) => v.entityId === request.entityId && v.code === request.code && !v.annulled)
      .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    const inForceOn = (day: string) => live.findLast((v) => v.effectiveFrom <= day);
    const version =
      live.find((v) => v.id === request.pinnedVersionId) ??
      inForceOn(request.createdOn) ??
      inForceOn(today());
    return version
      ? {
          source: 'official',
          versionId: version.id,
          formVersion: version.formVersion,
          signatureFields: version.signatureFields,
        }
      : { source: 'provisional', signatureFields: bothBoxes };
  };

  return {
    store,
    forms: {
      describe: (request) => Promise.resolve(inUse(request)),
      render: (request) => {
        if (store.failure) return Promise.resolve(err(store.failure));
        store.rendered.push(request);
        const form = inUse(request);
        const signatures = Object.keys(request.signatures ?? {}).filter((field) =>
          form.signatureFields.includes(field),
        );
        const bytes = new TextEncoder().encode(JSON.stringify({ ...request.values, signatures }));
        return Promise.resolve(ok({ bytes, form }));
      },
    },
    plantVersion: (version) => {
      const id = newId();
      store.versions.push({ signatureFields: bothBoxes, ...version, id, annulled: false });
      return id;
    },
    annulVersion: (versionId) => {
      store.versions = store.versions.map((v) =>
        v.id === versionId ? { ...v, annulled: true } : v,
      );
    },
  };
}
