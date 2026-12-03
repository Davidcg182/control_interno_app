import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

export function NoAccess() {
  return (
    <Alert>
      <AlertTitle>Sin acceso</AlertTitle>
      <AlertDescription>No tienes acceso a este módulo.</AlertDescription>
    </Alert>
  );
}
