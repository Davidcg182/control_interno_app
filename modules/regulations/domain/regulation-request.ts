import { err, ok, type Result } from '@app/kernel/result';
import { type ArticlePrefixes, normalizeArticlePrefixes } from './article-scope.ts';
import type { CorpusSource } from './corpus-source.ts';
import { isNote } from './signature.ts';

export const regulationRequestKinds = ['include', 'change', 'remove'] as const;
export type RegulationRequestKind = (typeof regulationRequestKinds)[number];

export const regulationRequestStatuses = ['pending', 'fulfilled', 'rejected', 'cancelled'] as const;
export type RegulationRequestStatus = (typeof regulationRequestStatuses)[number];

// What a head of control asks the operator about the national norms.
interface RequestedRegulation {
  readonly id: string;
  readonly entityId: string;
  readonly kind: RegulationRequestKind;
  // As the head wrote it to include one; the title of the norm in force otherwise.
  readonly norm: string;
  readonly sourceCode?: string;
  readonly articlePrefixes: ArticlePrefixes;
  readonly reason: string;
  readonly requestedBy: string;
  readonly requestedAt: string;
}

// Happens once: the operator answers it or the head cancels it.
export interface RequestClosure {
  readonly status: Exclude<RegulationRequestStatus, 'pending'>;
  // Also the id of its activity entry, so a retry completes it and never repeats it.
  readonly closureId: string;
  readonly closedBy: string;
  readonly closedAt: string;
  // Only the operator answers.
  readonly response?: string;
}

export type PendingRegulationRequest = RequestedRegulation & { readonly status: 'pending' };
export type RegulationRequest = PendingRegulationRequest | (RequestedRegulation & RequestClosure);

// What the head asks: to include a norm by its name, or to change or remove one in force.
export type RequestSubject =
  | { readonly kind: 'include'; readonly norm: string; readonly articlePrefixes: readonly string[] }
  | {
      readonly kind: 'change';
      readonly source: Pick<CorpusSource, 'code' | 'title' | 'kind'>;
      readonly articlePrefixes: readonly string[];
    }
  | { readonly kind: 'remove'; readonly source: Pick<CorpusSource, 'code' | 'title' | 'kind'> };

export type NewRequestError = 'invalid_norm' | 'invalid_article_prefix' | 'invalid_reason';

export function newRegulationRequest(
  subject: RequestSubject,
  request: Pick<
    PendingRegulationRequest,
    'id' | 'entityId' | 'reason' | 'requestedBy' | 'requestedAt'
  >,
): Result<PendingRegulationRequest, NewRequestError> {
  const norm = subject.kind === 'include' ? subject.norm.trim() : subject.source.title;
  if (norm.length < 1 || norm.length > 200) return err('invalid_norm');
  const scope = normalizeArticlePrefixes(subject.kind === 'remove' ? [] : subject.articlePrefixes);
  if (!scope.ok) return scope;
  if (scope.value.length > 0 && subject.kind === 'change' && subject.source.kind === 'guide') {
    return err('invalid_article_prefix');
  }
  const reason = request.reason.trim();
  if (!isNote(reason)) return err('invalid_reason');
  return ok({
    ...request,
    kind: subject.kind,
    norm,
    ...(subject.kind === 'include' ? {} : { sourceCode: subject.source.code }),
    articlePrefixes: scope.value,
    reason,
    status: 'pending',
  });
}

export type ClosureError = 'request_closed' | 'invalid_response';
export type ClosureCheck = { status: 'new' | 'repeated'; closure: RequestClosure };

// Repeating a closure answers the stored one, so a retry never leaves two.
export function checkClosure(
  request: RegulationRequest,
  requested: RequestClosure,
): Result<ClosureCheck, ClosureError> {
  const response = requested.response?.trim();
  if (response !== undefined && !isNote(response)) return err('invalid_response');
  if (request.status === 'pending') {
    return ok({
      status: 'new',
      closure: { ...requested, ...(response === undefined ? {} : { response }) },
    });
  }
  return request.status === requested.status && request.response === response
    ? ok({ status: 'repeated', closure: request })
    : err('request_closed');
}
