import type { LayoutLine } from '../../domain/document-layout.ts';

export const testGuide = {
  code: 'GUIA-AUD-DAFP',
  title: 'Guía del DAFP para la gestión estratégica de la auditoría interna',
  kind: 'guide',
  url: 'https://www.funcionpublica.gov.co/eva_/publicaciones',
} as const;

export const testGuideFile = {
  officialVersion: '5',
  sourceFile: 'Guia_Gestion_Estrategica_Auditoria_Interna_V5.pdf',
} as const;

const at = (page: number, top: number, text: string, fontSize = 11): LayoutLine => ({
  page,
  top,
  x0: 51,
  text,
  bold: null,
  column: 'main',
  fontSize,
});
const row = (page: number, top: number, text: string, header = false): LayoutLine => ({
  ...at(page, top, text),
  table: { header },
});

export const guideFindingsSection =
  'Capítulo 5. Dominio V- Desempeño de los servicios de auditoría interna › ' +
  '5.2. Fase 3: Ejecución de la auditoría › ' +
  '5.2.4. Análisis, evaluación y documentación de los hallazgos de auditoría';

// What the fake layout reader returns for the Guide: cover, introduction, a numbered section with
// a table, and the annexes (with layoutBytes).
export const guideLines: LayoutLine[] = [
  at(1, 201, 'GUÍA PARA LA GESTIÓN ESTRATÉGICA Y EL FORTALECIMIENTO', 18),
  at(1, 361, 'Dirección de Gestión y Desempeño Institucional', 14),
  at(2, 107, 'Introducción', 28),
  at(
    2,
    200,
    'La auditoría interna agrega valor a la gestión pública con independencia y objetividad.',
  ),
  at(3, 107, 'Capítulo 5', 28),
  at(3, 227, 'Dominio V- Desempeño de los servicios de auditoría interna', 28),
  at(3, 300, '5.2. Fase 3: Ejecución de la auditoría', 14),
  at(3, 350, '5.2.4. Análisis, evaluación y documentación de los hallazgos de auditoría.', 12),
  at(3, 400, 'Cada hallazgo se documenta con su condición, criterio, causa y efecto.'),
  at(4, 66, 'Tabla 25. Características mínimas del informe ejecutivo', 9),
  row(4, 112, 'Característica | Informe Ejecutivo', true),
  row(4, 112, 'Recomendaciones | Si'),
  at(5, 107, 'Anexos', 28),
  at(5, 200, 'Formato de reporte de hallazgos.'),
];
