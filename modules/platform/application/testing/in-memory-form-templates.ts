import { createHash } from 'node:crypto';
import { ok } from '@app/kernel/result';
import type { DesignTag } from '../../domain/form-design.ts';
import {
  checkFormAnnulment,
  checkFormRegistration,
  type FormTemplateAnnulment,
  type FormTemplateVersion,
} from '../../domain/form-template-version.ts';
import type {
  DesignInspection,
  FormDesignInspector,
  FormDesignStore,
  FormTemplateRepository,
  FormTemplateVersionView,
} from '../ports.ts';

export interface InMemoryFormTemplates {
  store: {
    versions: FormTemplateVersion[];
    annulments: FormTemplateAnnulment[];
    objects: Map<string, Uint8Array>;
    inspected: Uint8Array[];
  };
  repository: FormTemplateRepository;
  designs: FormDesignStore;
  inspector: FormDesignInspector;
  designHasTags: (tags: readonly DesignTag[]) => void;
  designIsRejected: (inspection: Exclude<DesignInspection, { ok: true }>) => void;
  storageFails: (error: Error) => void;
}

export const sha256Of = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

const viewOf = (
  version: FormTemplateVersion,
  annulment: FormTemplateAnnulment | undefined,
): FormTemplateVersionView => ({
  id: version.id,
  entityId: version.entityId,
  code: version.code,
  formVersion: version.formVersion,
  title: version.title,
  effectiveFrom: version.effectiveFrom,
  schema: { fields: version.schema.fields },
  design: version.design,
  sourceFile: version.sourceFile,
  registeredBy: version.registeredBy,
  registeredByUserId: version.registeredByUserId,
  ...(annulment ? { annulment } : {}),
});

const sameBytes = (a: Uint8Array, b: Uint8Array) => sha256Of(a) === sha256Of(b);

// Behaves like the adapters: reads are scoped to the entity (as the RLS does), the rules
// are checked again when saving, and a put never overwrites different bytes.
// The inspector answers with the tags the test prepares instead of reading a real .docx.
export function createInMemoryFormTemplates(): InMemoryFormTemplates {
  const store: InMemoryFormTemplates['store'] = {
    versions: [],
    annulments: [],
    objects: new Map(),
    inspected: [],
  };
  let inspection = (bytes: Uint8Array): DesignInspection =>
    ok({ tags: [], sha256: sha256Of(bytes), sizeBytes: bytes.byteLength });
  let storageError: Error | undefined;

  const list = (entityId: string, code?: string): FormTemplateVersionView[] =>
    store.versions
      .filter((v) => v.entityId === entityId && (code === undefined || v.code === code))
      .map((v) =>
        viewOf(
          v,
          store.annulments.find((a) => a.versionId === v.id),
        ),
      )
      .sort(
        (a, b) => a.code.localeCompare(b.code) || a.effectiveFrom.localeCompare(b.effectiveFrom),
      );

  const repository: FormTemplateRepository = {
    list: (entityId, code) => Promise.resolve(list(entityId, code)),
    find: (entityId, versionId) =>
      Promise.resolve(list(entityId).find((v) => v.id === versionId) ?? null),
    save: (version) => {
      if (store.versions.some((v) => v.id === version.id)) return Promise.resolve(ok(undefined));
      const allowed = checkFormRegistration(list(version.entityId, version.code), version);
      if (allowed.ok) store.versions.push(version);
      return Promise.resolve(allowed);
    },
    saveAnnulment: (annulment) => {
      const version = list(annulment.entityId).find((v) => v.id === annulment.versionId);
      if (!version) return Promise.resolve(false);
      const checked = checkFormAnnulment(list(annulment.entityId, version.code), annulment);
      if (!checked.ok || checked.value.status === 'repeated') return Promise.resolve(false);
      store.annulments.push(annulment);
      return Promise.resolve(true);
    },
    findEffective: (entityId, code, on) =>
      Promise.resolve(
        list(entityId, code).findLast((v) => !v.annulment && v.effectiveFrom <= on) ?? null,
      ),
  };

  const designs: FormDesignStore = {
    put: (objectKey, bytes) => {
      if (storageError) return Promise.reject(storageError);
      const existing = store.objects.get(objectKey);
      if (existing && !sameBytes(existing, bytes)) {
        return Promise.reject(new Error(`Object ${objectKey} exists with other content`));
      }
      store.objects.set(objectKey, bytes);
      return Promise.resolve();
    },
  };

  const inspector: FormDesignInspector = {
    inspect: (bytes) => {
      store.inspected.push(bytes);
      return Promise.resolve(inspection(bytes));
    },
  };

  return {
    store,
    repository,
    designs,
    inspector,
    designHasTags: (tags) => {
      inspection = (bytes) => ok({ tags, sha256: sha256Of(bytes), sizeBytes: bytes.byteLength });
    },
    designIsRejected: (rejection) => {
      inspection = () => rejection;
    },
    storageFails: (error) => {
      storageError = error;
    },
  };
}
