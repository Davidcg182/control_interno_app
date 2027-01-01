import type { AuditPlanDto, DrawnSignatureDto, PlanSignerDto } from '@app/audits/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { type SubmitEvent, useState } from 'react';
import { approveAuditPlan, auditParticipantsQueryOptions } from '@/api/audits';
import { useAttemptKey } from '@/api/use-attempt-key';
import { AuditPlanProblem, isOutdated } from '@/components/audit-plan-problem';
import { SignaturePad } from '@/components/signature-pad';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { signerList, signerNames } from '@/lib/plan-signers';

const allSigners = Object.keys(signerNames) as PlanSignerDto[];

interface ApprovePlanDialogProps {
  auditId: string;
  plan: AuditPlanDto;
  signers: PlanSignerDto[];
  onApproved: () => Promise<unknown>;
  onOutdated: (error: Error) => Promise<unknown>;
  onClose: () => void;
}

/** What is drawn lives only here: closing forgets it, and it is stored nowhere in the browser. */
export function ApprovePlanDialog({
  auditId,
  plan,
  signers,
  onApproved,
  onOutdated,
  onClose,
}: ApprovePlanDialogProps) {
  const participants = useQuery(auditParticipantsQueryOptions(auditId)).data?.participants;
  const attempt = useAttemptKey();
  // The one the person is looking at, even if the plan is read again behind the dialog.
  const [revision] = useState(plan.revision);
  const [drawn, setDrawn] = useState<Partial<Record<PlanSignerDto, DrawnSignatureDto>>>({});
  const signatures = Object.fromEntries(
    Object.entries(drawn).filter(([, strokes]) => strokes.length > 0),
  );
  const pending = allSigners.filter((signer) => !(signer in signatures));

  const approve = useMutation({
    mutationFn: () => {
      const body = { revision, signatures };
      return approveAuditPlan(auditId, body, attempt.keyFor(body));
    },
    // Otherwise the cache of requests would hold the strokes for minutes.
    gcTime: 0,
    onSuccess: async () => {
      onClose();
      await onApproved();
    },
    onError: async (error) => {
      if (!isOutdated(error)) return;
      onClose();
      await onOutdated(error);
    },
  });
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    approve.mutate();
  };
  const nameOf: Record<PlanSignerDto, string | null> = {
    lead_auditor: participants?.find((p) => p.role === 'lead_auditor')?.displayName ?? null,
    process_owner: plan.content.processOwner,
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !approve.isPending) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
        // A stroke that ends outside, or a stray click, must not throw the signatures away.
        onInteractOutside={(event) => {
          event.preventDefault();
        }}
      >
        <form className="flex flex-col gap-4" onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>Aprobar el plan</DialogTitle>
            <DialogDescription>
              El plan y sus normas no se podrán cambiar después; para corregirlos habrá que crear
              una versión nueva. Firmar aquí es opcional: también puedes subir después el documento
              firmado.
            </DialogDescription>
          </DialogHeader>
          {signers.map((signer) => (
            <SignaturePad
              key={signer}
              signer={signerNames[signer]}
              name={nameOf[signer]}
              onChange={(strokes) => {
                setDrawn((current) => ({ ...current, [signer]: strokes }));
              }}
            />
          ))}
          <p role="status">
            {pending.length > 0 &&
              `${pending.length === 1 ? 'Quedará pendiente' : 'Quedarán pendientes'} ${signerList(pending, 'la ')}.`}
          </p>
          {approve.isError && <AuditPlanProblem error={approve.error} />}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={approve.isPending} onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" disabled={approve.isPending}>
              {approve.isPending ? 'Aprobando…' : 'Aprobar y bloquear'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
