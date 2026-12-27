import type { ReminderNotice } from '../domain/reminder.ts';
import type { OutgoingEmail } from './ports.ts';

// Wired by the composition root: the product name lives in contracts, which use cases never import.
export interface MailContext {
  readonly productName: string;
  readonly appUrl: string;
  readonly timeZone: string;
}

const longDate = (timeZone: string) =>
  new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeZone });

// A calendar date has no time zone: noon UTC keeps it on the same day.
const calendarDate = (day: string) => longDate('UTC').format(new Date(`${day}T12:00:00Z`));

// Plain text with fixed wording: nothing the inviter typed (not even the invitee's name) reaches
// the message, so an invitation cannot be turned into phishing.
export function invitationEmail(
  context: MailContext,
  input: {
    to: string;
    entityName: string;
    roleName: string;
    expiresAt: Date;
    activation: 'sent' | 'already_activated';
  },
): OutgoingEmail {
  const { productName, appUrl, timeZone } = context;
  const { to, entityName, roleName, expiresAt, activation } = input;
  const howToEnter =
    activation === 'sent'
      ? `Te llegará otro correo con un enlace para crear tu contraseña; después entra en ${appUrl} con este mismo correo.`
      : `Entra en ${appUrl} con tu contraseña de siempre.`;
  return {
    to,
    subject: `Invitación a ${productName}`,
    text: [
      'Hola:',
      '',
      `${entityName} te invitó a ${productName} con el rol ${roleName}.`,
      '',
      howToEnter,
      '',
      `La invitación vence el ${longDate(timeZone).format(expiresAt)}.`,
      '',
      'Si no esperabas este correo, puedes ignorarlo.',
    ].join('\n'),
  };
}

const reminderSubjects: Record<ReminderNotice, (date: string) => string> = {
  upcoming: (date) => `vence el ${date}`,
  due_today: () => 'vence hoy',
  overdue: (date) => `venció el ${date}`,
};

export function reminderEmail(
  context: MailContext,
  input: { to: string; notice: ReminderNotice; subjectLabel: string; dueOn: string },
): OutgoingEmail {
  const { productName, appUrl } = context;
  const when = reminderSubjects[input.notice](calendarDate(input.dueOn));
  return {
    to: input.to,
    subject: `Recordatorio de ${productName}: ${when}`,
    text: [
      'Hola:',
      '',
      `Tu recordatorio sobre «${input.subjectLabel}» ${when}.`,
      '',
      `Puedes verlo en ${appUrl}. Cuando termines, márcalo como hecho.`,
    ].join('\n'),
  };
}
