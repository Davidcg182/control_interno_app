import { useBlocker } from '@tanstack/react-router';
import { ConfirmDialog } from '@/components/confirm-dialog';

/** Asks before leaving the page, or closing it, with something written and not saved. */
export function UnsavedChangesGuard({ unsaved }: { unsaved: boolean }) {
  const blocker = useBlocker({
    shouldBlockFn: () => unsaved,
    enableBeforeUnload: () => unsaved,
    withResolver: true,
  });
  return (
    <ConfirmDialog
      open={blocker.status === 'blocked'}
      title="Tienes cambios sin guardar"
      warning="Si sales ahora, se pierde lo que escribiste."
      confirmLabel="Salir sin guardar"
      cancelLabel="Seguir escribiendo"
      onConfirm={() => blocker.proceed?.()}
      onCancel={() => blocker.reset?.()}
    />
  );
}
