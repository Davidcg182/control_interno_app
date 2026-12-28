import { z } from 'zod';
import { ApiProblem } from '@/api/client';
import { Alert, AlertDescription } from '@/components/ui/alert';

const messages: Record<string, string> = {
  admin_limit_reached: 'Una entidad tiene como máximo dos jefes de control.',
  entity_deactivated: 'La entidad está de baja. Reactívala para enviar invitaciones.',
  last_admin_required: 'Debe haber al menos un jefe de control.',
  cannot_grant_role: 'No puedes asignar un rol con permisos que no tienes.',
  validation_failed: 'Revisa los datos del formulario.',
  resend_too_soon: 'La invitación se envió hace menos de un minuto. Espera para reenviarla.',
};

const dateFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long' });

function messageOf(error: Error): string {
  if (!(error instanceof ApiProblem)) return 'No se pudo completar la acción. Intenta de nuevo.';
  if (error.code === 'email_already_registered') {
    const since = z.iso.datetime({ offset: true }).safeParse(error.extensions['registeredSince']);
    const date = since.success ? ` desde el ${dateFormat.format(new Date(since.data))}` : '';
    return `Ese correo ya está registrado en la plataforma${date}.`;
  }
  return messages[error.code] ?? 'No se pudo completar la acción. Intenta de nuevo.';
}

export function TeamProblem({ error }: { error: Error }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{messageOf(error)}</AlertDescription>
    </Alert>
  );
}
