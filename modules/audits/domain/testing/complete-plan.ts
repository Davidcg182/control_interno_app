import type { AuditPlanContent } from '../audit-plan.ts';

/** Every box the approval asks for, with a criterion on LEY-87-1993. */
export const completePlan: AuditPlanContent = {
  startDate: '2026-12-10',
  endDate: '2026-12-20',
  auditNumber: '007',
  objective: 'Verificar el proceso',
  auditedArea: 'Secretaría Jurídica',
  auditedProcess: 'Contratación',
  processOwner: 'Marta Ruiz',
  otherNotified: 'Ninguno',
  scope: 'Vigencia 2026',
  resources: 'Dos auditores',
  risksAndOpportunities: 'Contratos sin liquidar',
  otherReferenceDocuments: '',
  methodology: 'Muestreo',
  observations: '',
  openingDate: '2026-12-10',
  openingTime: '08:00',
  openingPlace: 'Sala 1',
  closingDate: '2026-12-20',
  closingTime: '16:30',
  closingPlace: 'Sala 2',
  criteria: [{ regulationCode: 'LEY-87-1993', text: 'Artículo 2' }],
  agenda: [
    {
      activity: 'Apertura',
      auditee: 'Marta Ruiz',
      auditor: 'Ana Gómez',
      date: '2026-12-10',
      startTime: '08:00',
      endTime: '09:30',
      place: 'Sala 1',
    },
  ],
};
