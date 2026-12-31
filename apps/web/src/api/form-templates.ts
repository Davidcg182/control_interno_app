import {
  annulledFormVersionSchema,
  formDesignContentType,
  formTemplateListSchema,
  type InspectedFieldDto,
  inspectedFormDesignSchema,
  registeredFormVersionSchema,
} from '@app/platform/contracts';
import { queryOptions, skipToken } from '@tanstack/react-query';
import { getFile, getJson, postJson, putJson } from './client';
import { withKey, withType } from './uploads';

const root = '/api/form-templates';

export const formTemplatesQueryOptions = queryOptions({
  queryKey: ['form-templates'],
  queryFn: () => getJson(root, formTemplateListSchema),
  refetchOnWindowFocus: false,
});

export interface ChosenDesign {
  file: File;
  // Tells two choices of the same file apart: it may have been corrected in between.
  choice: number;
}

const queryOf = (values: Record<string, string>, optionalSections: readonly string[] | undefined) =>
  new URLSearchParams({
    ...values,
    ...(optionalSections ? { optionalSections: optionalSections.join(',') } : {}),
  }).toString();

/** Reads the file without storing anything. No optional sections: nobody has chosen them yet. */
export const inspectionQueryOptions = (
  code: string,
  design: ChosenDesign | null,
  optionalSections: readonly string[] | undefined,
) =>
  queryOptions({
    queryKey: ['form-design', design?.choice, code, optionalSections],
    queryFn:
      design && code
        ? () =>
            postJson(
              `${root}/inspections?${queryOf({ code, fileName: design.file.name }, optionalSections)}`,
              inspectedFormDesignSchema,
              { body: withType(design.file, formDesignContentType) },
            )
        : skipToken,
    // The fields stay while a section changes, but never those of another file.
    placeholderData: (previous, query) =>
      query?.queryKey[1] === design?.choice ? previous : undefined,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
    gcTime: 0,
  });

/** The sections the person may choose about and that are now optional. */
export const optionalAmong = (fields: readonly InspectedFieldDto[]): string[] =>
  fields.flatMap((field) => [
    ...(field.choosable && field.kind === 'condition' ? [field.path] : []),
    ...optionalAmong(field.fields ?? []),
  ]);

export interface FormVersionDetails {
  code: string;
  formVersion: string;
  title: string;
  effectiveFrom: string;
}

export const registerFormVersion = (
  details: FormVersionDetails,
  file: File,
  optionalSections: readonly string[],
  idempotencyKey: string,
) =>
  postJson(
    `${root}?${queryOf({ ...details, fileName: file.name }, optionalSections)}`,
    registeredFormVersionSchema,
    { body: withType(file, formDesignContentType), headers: withKey(idempotencyKey) },
  );

export const annulFormVersion = (versionId: string, note: string) =>
  putJson(
    `${root}/versions/${encodeURIComponent(versionId)}/annulment`,
    annulledFormVersionSchema,
    { body: { note } },
  );

export const downloadBaseForm = (code: string) =>
  getFile(`${root}/base/${encodeURIComponent(code)}`);
