const planNames: Record<string, string> = {
  startDate: 'Fecha de inicio',
  endDate: 'Fecha de finalización',
  auditNumber: 'Auditoría No.',
  objective: 'Objetivo',
  auditedArea: 'Área a auditar',
  auditedProcess: 'Proceso a auditar',
  processOwner: 'Líder del proceso',
  leadAuditor: 'Auditor líder',
  companionAuditors: 'Auditores acompañantes',
  otherNotified: 'Otros notificados',
  scope: 'Alcance',
  resources: 'Recursos',
  risksAndOpportunities: 'Riesgos y oportunidades',
  criteria: 'Criterio',
  referenceDocuments: 'Documentos de referencia',
  methodology: 'Metodología',
  observations: 'Observaciones',
  openingDate: 'Fecha de apertura',
  openingTime: 'Hora de apertura',
  openingPlace: 'Lugar de apertura',
  closingDate: 'Fecha de cierre',
  closingTime: 'Hora de cierre',
  closingPlace: 'Lugar de cierre',
  agenda: 'Agenda',
  'agenda.activity': 'Agenda: actividad',
  'agenda.auditee': 'Agenda: auditado',
  'agenda.auditor': 'Agenda: auditor',
  'agenda.date': 'Agenda: fecha',
  'agenda.startTime': 'Agenda: hora de inicio',
  'agenda.endTime': 'Agenda: hora final',
  'agenda.place': 'Agenda: lugar',
  approvedMark: 'Aprobación: SI',
  rejectedMark: 'Aprobación: NO',
  deliveryDay: 'Entrega del plan: día',
  deliveryMonth: 'Entrega del plan: mes',
  deliveryYear: 'Entrega del plan: año',
  leadAuditorSignature: 'Firma del auditor líder',
  processOwnerSignature: 'Firma del líder del proceso',
};

const phaseNames = (field: string, phase: string) => ({
  [field]: phase,
  [`${field}.startsPhase`]: `${phase}: inicio de la fase`,
  [`${field}.question`]: `${phase}: pregunta`,
  [`${field}.finding`]: `${phase}: hallazgo`,
  [`${field}.observationMark`]: `${phase}: observación`,
  [`${field}.nonconformityMark`]: `${phase}: no conformidad`,
});

const checklistNames: Record<string, string> = {
  auditType: 'Tipo de auditoría',
  auditNumber: 'Auditoría No.',
  date: 'Fecha',
  auditedArea: 'Área auditada',
  auditedProcess: 'Proceso auditado',
  processOwner: 'Líder del proceso',
  criteria: 'Criterios',
  leadAuditor: 'Auditor líder',
  companionAuditors: 'Auditores acompañantes',
  ...phaseNames('planItems', 'Planear'),
  ...phaseNames('doItems', 'Hacer'),
  ...phaseNames('checkItems', 'Verificar'),
  ...phaseNames('actItems', 'Actuar'),
};

// By form: two of them may call the same tag in different ways.
const namesByForm: Record<string, Record<string, string>> = {
  'FO-EM-03': planNames,
  'FO-EM-04': checklistNames,
};

/** What a form calls each of its tags; a tag without a name here shows as it is. */
export const formFieldName = (code: string, path: string): string =>
  namesByForm[code]?.[path] ?? path;

export const planFieldName = (path: string): string => formFieldName('FO-EM-03', path);

const agendaCell = /^agenda\.(\d+)\.(\w+)$/;

const missingNames: Record<string, string> = {
  criteria: 'Al menos un criterio',
  agenda: 'Al menos una actividad en la agenda',
  referenceDocuments: 'Al menos una norma',
};

/** A box that has to be filled before approving; a cell of the agenda says of which activity. */
export function missingBoxName(path: string): string {
  const [, index, cell] = agendaCell.exec(path) ?? [];
  if (cell === undefined) return missingNames[path] ?? planFieldName(path);
  const name = planFieldName(`agenda.${cell}`).replace('Agenda: ', '');
  return `Actividad ${String(Number(index) + 1)}: ${name}`;
}
