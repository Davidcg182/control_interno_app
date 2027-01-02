import { formatAuditMoment } from '@/api/audits';

/** A person who is no longer active has no name. */
export const whoAndWhen = ({ displayName, at }: { displayName: string | null; at: string }) =>
  `${displayName ?? 'usuario deshabilitado'} el ${formatAuditMoment(at)}`;
