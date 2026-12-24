import { newId } from '@app/kernel/id';
import type { LayoutLine } from '../../domain/document-layout.ts';
import type { RegulationsActor } from '../actor.ts';
import {
  registerEntityDocument,
  type RegisterEntityDocumentInput,
} from '../register-entity-document.ts';
import { retireEntityDocument, type RetireEntityDocumentInput } from '../retire-entity-document.ts';
import type { InMemoryRegulations } from './in-memory-regulations.ts';

let top = 100;
const line = (page: number, text: string, bold: string | null = null): LayoutLine => {
  top += 14;
  return { page, top, x0: 57, text, bold, column: 'main' };
};
const heading = (page: number, text: string) => line(page, text, text);

// What the fake layout reader returns for bytes made with layoutBytes.
export const layoutBytes = (lines: readonly LayoutLine[], pageCount = 2): Uint8Array =>
  new TextEncoder().encode(JSON.stringify({ lines, pageCount }));

export const procedureLines: LayoutLine[] = [
  heading(1, '1. OBJETIVO'),
  line(1, 'Describir la metodología para realizar las auditorías internas de gestión.'),
  heading(1, '5. CONTENIDO'),
  line(
    1,
    '8. Realizar la Reunión de Cierre: El auditor presenta los hallazgos al auditado en la reunión.',
    '8. Realizar la Reunión de Cierre:',
  ),
  line(
    2,
    '9. Elaborar el Informe: El auditor redacta el informe definitivo de auditoría interna.',
    '9. Elaborar el Informe:',
  ),
];

export const statuteLines: LayoutLine[] = [
  heading(1, 'INTRODUCCIÓN'),
  line(1, 'El presente estatuto compila el marco de la auditoría interna municipal.'),
  heading(1, '2. OBJETIVOS'),
  heading(1, '2.1. Objetivo del Estatuto.'),
  line(2, 'Establecer los lineamientos de independencia y objetividad del auditor interno.'),
];

export const testDocuments = {
  procedure: {
    code: 'PR-EM-01',
    title: 'Procedimiento para las Auditorías Internas',
    kind: 'procedure',
    officialVersion: '09',
    effectiveFrom: '2024-09-09',
    note: 'Carga inicial',
    sourceFile: 'PR-EM-01 Procedimiento para las Auditorias Internas.pdf',
  },
  statute: {
    code: 'EST-AUD-INT',
    title: 'Estatuto de Auditoría Interna',
    kind: 'statute',
    officialVersion: '2',
    effectiveFrom: '2022-03-01',
    note: 'Carga inicial',
    sourceFile: 'estatuto-de-auditoria-interna-2022.pdf',
  },
} as const;

// The PR-EM-01 as its head of control registers and retires it.
export function documentActions(regulations: InMemoryRegulations, actor: RegulationsActor) {
  const register = (overrides: Partial<RegisterEntityDocumentInput> = {}) =>
    registerEntityDocument(regulations.deps, {
      actor,
      versionId: newId(),
      ...testDocuments.procedure,
      bytes: layoutBytes(procedureLines),
      signal: new AbortController().signal,
      ...overrides,
    });
  const planted = async (overrides: Partial<RegisterEntityDocumentInput> = {}) => {
    const registered = await register(overrides);
    if (!registered.ok) throw new Error(registered.error);
    return registered.value.versionId;
  };
  const retire = (overrides: Partial<RetireEntityDocumentInput> = {}) =>
    retireEntityDocument(regulations.deps, {
      actor,
      retirementId: newId(),
      code: testDocuments.procedure.code,
      retiredFrom: '2026-12-15',
      note: ' Reemplazado por otro procedimiento ',
      ...overrides,
    });
  return { register, planted, retire };
}
