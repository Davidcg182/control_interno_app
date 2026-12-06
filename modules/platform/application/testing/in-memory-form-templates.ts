import { createHash } from 'node:crypto';
import { err, ok } from '@app/kernel/result';
import type { DesignTag } from '../../domain/form-design.ts';
import type { FormTemplateVersion } from '../../domain/form-template-version.ts';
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

const viewOf = (version: FormTemplateVersion): FormTemplateVersionView => ({
  id: version.id,
  entityId: version.entityId,
  code: version.code,
  formVersion: version.formVersion,
  title: version.title,
  effectiveFrom: version.effectiveFrom,
  schema: { fields: version.schema.fields },
  design: version.design,
});

const sameBytes = (a: Uint8Array, b: Uint8Array) => sha256Of(a) === sha256Of(b);

// Behaves like the adapters: reads are scoped to the entity (as the RLS does), the unique
// constraints of form_template_versions hold, and a put never overwrites different bytes.
// The inspector answers with the tags the test prepares instead of reading a real .docx.
export function createInMemoryFormTemplates(): InMemoryFormTemplates {
  const store: InMemoryFormTemplates['store'] = { versions: [], objects: new Map(), inspected: [] };
  let inspection = (bytes: Uint8Array): DesignInspection =>
    ok({ tags: [], sha256: sha256Of(bytes), sizeBytes: bytes.byteLength });
  let storageError: Error | undefined;

  const repository: FormTemplateRepository = {
    save: (version) => {
      const sameCode = store.versions.filter(
        (v) => v.entityId === version.entityId && v.code === version.code,
      );
      if (store.versions.some((v) => v.id === version.id)) return Promise.resolve(ok(undefined));
      if (sameCode.some((v) => v.formVersion === version.formVersion)) {
        return Promise.resolve(err('duplicate_version'));
      }
      if (sameCode.some((v) => v.effectiveFrom === version.effectiveFrom)) {
        return Promise.resolve(err('duplicate_effective_date'));
      }
      store.versions.push(version);
      return Promise.resolve(ok(undefined));
    },
    findEffective: (entityId, code, on) => {
      const effective = store.versions
        .filter((v) => v.entityId === entityId && v.code === code && v.effectiveFrom <= on)
        .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
      return Promise.resolve(effective ? viewOf(effective) : null);
    },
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
