export type AuditFormFieldKind = 'text' | 'condition' | 'list' | 'photos';

export interface AuditFormField {
  readonly name: string;
  readonly kind: AuditFormFieldKind;
  readonly fields?: readonly AuditFormField[];
}

export const texts = (...names: string[]): AuditFormField[] =>
  names.map((name) => ({ name, kind: 'text' }));
