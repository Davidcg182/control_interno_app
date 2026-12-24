import {
  annulledEntityDocumentEventSchema,
  type DocumentEventDto,
  entityDocumentListSchema,
  type RegisterEntityDocumentQueryDto,
  registeredEntityDocumentSchema,
  type RetireEntityDocumentRequestDto,
  retiredEntityDocumentSchema,
} from '@app/regulations/contracts';
import { queryOptions } from '@tanstack/react-query';
import { getJson, postJson, putJson } from './client';
import { withKey, withType } from './uploads';

const root = '/api/regulations/documents';

export const entityDocumentsQueryOptions = queryOptions({
  queryKey: ['entity-documents'],
  queryFn: () => getJson(root, entityDocumentListSchema),
  refetchOnWindowFocus: false,
});

export type DocumentDetails = Omit<RegisterEntityDocumentQueryDto, 'fileName'>;

export const registerDocument = (details: DocumentDetails, file: File, idempotencyKey: string) =>
  postJson(
    `${root}?${new URLSearchParams({ ...details, fileName: file.name }).toString()}`,
    registeredEntityDocumentSchema,
    { body: withType(file, 'application/pdf'), headers: withKey(idempotencyKey) },
  );

export const retireDocument = (
  code: string,
  retirement: RetireEntityDocumentRequestDto,
  idempotencyKey: string,
) =>
  postJson(`${root}/${encodeURIComponent(code)}/retirements`, retiredEntityDocumentSchema, {
    body: retirement,
    headers: withKey(idempotencyKey),
  });

export const annulDocumentEvent = ({ type, id }: DocumentEventDto, note: string) =>
  putJson(
    `${root}/${type === 'version' ? 'versions' : 'retirements'}/${encodeURIComponent(id)}/annulment`,
    annulledEntityDocumentEventSchema,
    { body: { note } },
  );
