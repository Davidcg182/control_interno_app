import { createHash } from 'node:crypto';
import { err, ok } from '@app/kernel/result';
import type { DesignTag } from '../../domain/form-design.ts';
import type { FormDefinition } from '../../domain/form-definition.ts';
import {
  checkFormAnnulment,
  checkFormRegistration,
  type FormTemplateAnnulment,
  type FormTemplateVersion,
} from '../../domain/form-template-version.ts';
import type {
  DesignInspection,
  DocumentRenderer,
  FormDefinitions,
  FormDesignInspector,
  FormDesignStore,
  FormTemplateRepository,
  FormTemplateVersionView,
  FormSignatures,
  FormValues,
  PdfConverter,
} from '../ports.ts';

export interface InMemoryFormTemplates {
  store: {
    versions: FormTemplateVersion[];
    annulments: FormTemplateAnnulment[];
    objects: Map<string, Uint8Array>;
    inspected: Uint8Array[];
    filled: { design: Uint8Array; values: FormValues; signatures: FormSignatures }[];
  };
  repository: FormTemplateRepository;
  designs: FormDesignStore;
  inspector: FormDesignInspector;
  definitions: FormDefinitions;
  renderer: DocumentRenderer;
  pdf: PdfConverter;
  rendererAnswers: (error: 'busy' | 'failed') => void;
  pdfIsDown: () => void;
  designHasTags: (tags: readonly DesignTag[]) => void;
  designIsRejected: (inspection: Exclude<DesignInspection, { ok: true }>) => void;
  storageFails: (error: Error) => void;
}

// A form the app knows how to fill, small enough to read in a test.
export const testFormDefinition: FormDefinition = {
  code: 'FO-EM-03',
  title: 'Plan de auditoría',
  fields: [
    { name: 'objective', kind: 'text' },
    { name: 'place', kind: 'text' },
    { name: 'urgent', kind: 'condition' },
    { name: 'signature', kind: 'photos' },
    {
      name: 'agenda',
      kind: 'list',
      fields: [
        { name: 'activity', kind: 'text' },
        { name: 'place', kind: 'text' },
      ],
    },
  ],
};

export const testFormTags: DesignTag[] = [
  { name: 'objective', kind: 'value', children: [] },
  { name: 'place', kind: 'value', children: [] },
  { name: 'urgent', kind: 'inverted_section', children: [] },
  { name: 'signature', kind: 'raw_xml', children: [] },
  {
    name: 'agenda',
    kind: 'section',
    children: [
      { name: 'activity', kind: 'value', children: [] },
      { name: 'place', kind: 'value', children: [] },
    ],
  },
];

export const baseDesignOf = (code: string) => new TextEncoder().encode(`base design of ${code}`);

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
// The inspector answers with the tags the test prepares instead of reading a real .docx, and what
// the renderer gives back only says which design and output it came from.
export function createInMemoryFormTemplates(
  known: readonly FormDefinition[] = [testFormDefinition],
): InMemoryFormTemplates {
  const store: InMemoryFormTemplates['store'] = {
    versions: [],
    annulments: [],
    objects: new Map(),
    inspected: [],
    filled: [],
  };
  let inspection = (bytes: Uint8Array): DesignInspection =>
    ok({ tags: [], sha256: sha256Of(bytes), sizeBytes: bytes.byteLength });
  let storageError: Error | undefined;
  let renderError: 'busy' | 'failed' | undefined;
  let pdfDown = false;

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
    get: ({ objectKey, sha256 }) => {
      const stored = store.objects.get(objectKey);
      return stored && sha256Of(stored) === sha256
        ? Promise.resolve(stored)
        : Promise.reject(new Error(`Object ${objectKey} is missing or is not the registered one`));
    },
  };

  const definitions: FormDefinitions = {
    list: () => known,
    baseDesign: (code) => Promise.resolve(baseDesignOf(code)),
  };

  const wrapped = (prefix: string, bytes: Uint8Array) =>
    new TextEncoder().encode(`${prefix}(${new TextDecoder().decode(bytes)})`);
  const renderer: DocumentRenderer = {
    fill: (design, values, signatures) => {
      if (renderError) return Promise.resolve(err(renderError));
      store.filled.push({ design, values, signatures });
      return Promise.resolve(ok(wrapped('docx', design)));
    },
  };
  const pdf: PdfConverter = {
    convert: (docx) => Promise.resolve(pdfDown ? err('unavailable') : ok(wrapped('pdf', docx))),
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
    definitions,
    renderer,
    pdf,
    rendererAnswers: (error) => {
      renderError = error;
    },
    pdfIsDown: () => {
      pdfDown = true;
    },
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
