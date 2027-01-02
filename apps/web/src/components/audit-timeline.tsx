import type { AuditDto } from '@app/audits/contracts';
import { cn } from 'cn';
import { Link } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { auditStepLabels, auditStepStatusLabels } from '@/api/audits';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

type StepState = AuditDto['steps'][number];

/** The six steps of an audit in order, each with its status. The last four have no screen yet. */
export function AuditTimeline({ auditId, steps }: { auditId: string; steps: StepState[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Pasos</h2>
      <TooltipProvider>
        <ol aria-label="Pasos de la auditoría" className="flex max-w-xl flex-col">
          {steps.map(({ step, status }, index) => (
            <li
              key={step}
              aria-current={status === 'available' ? 'step' : undefined}
              className="relative pb-2 not-last:before:absolute not-last:before:top-6 not-last:before:-bottom-2 not-last:before:left-6 not-last:before:w-px not-last:before:bg-border"
            >
              {step === 'plan' || step === 'checklist' ? (
                <Link
                  to={step === 'plan' ? '/audits/$auditId/plan' : '/audits/$auditId/checklist'}
                  params={{ auditId }}
                  className={cn(stepClasses(status), 'hover:bg-muted')}
                >
                  <StepContent number={index + 1} step={step} status={status} />
                </Link>
              ) : (
                <ComingStep status={status}>
                  <StepContent number={index + 1} step={step} status={status} />
                </ComingStep>
              )}
            </li>
          ))}
        </ol>
      </TooltipProvider>
    </section>
  );
}

const stepClasses = (status: StepState['status']) =>
  cn(
    'flex w-full items-center gap-3 rounded-lg p-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
    status === 'available' && 'bg-muted',
  );

function ComingStep({ status, children }: Pick<StepState, 'status'> & { children: ReactNode }) {
  const [noticeOpen, setNoticeOpen] = useState(false);
  return (
    <Tooltip open={noticeOpen} onOpenChange={setNoticeOpen}>
      {/* aria-disabled and not disabled: a disabled button gets no focus, so no notice either. */}
      <TooltipTrigger
        type="button"
        aria-disabled="true"
        onFocus={({ currentTarget }) => {
          // Radix closes on scroll, and focusing an off-screen step scrolls: open once that is over.
          requestAnimationFrame(() => {
            if (document.activeElement === currentTarget) setNoticeOpen(true);
          });
        }}
        onClick={(event) => {
          // Radix ignores touch and closes on click, unless the click is prevented.
          event.preventDefault();
          setNoticeOpen(true);
        }}
        className={cn(stepClasses(status), 'cursor-default')}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>Disponible próximamente</TooltipContent>
    </Tooltip>
  );
}

function StepContent({ number, step, status }: { number: number } & StepState) {
  const { name, form } = auditStepLabels[step];
  return (
    <>
      <span
        className={cn(
          'relative flex size-8 shrink-0 items-center justify-center rounded-full border bg-background text-sm font-medium',
          status === 'available' && 'border-primary',
          status === 'completed' && 'border-primary bg-primary text-primary-foreground',
          status === 'locked' && 'text-muted-foreground',
        )}
      >
        {number}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn('font-medium', status === 'locked' && 'text-muted-foreground')}>
          {name}
        </span>
        <span className="text-sm text-muted-foreground">{form}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-sm">
        {status === 'completed' && <Check aria-hidden className="size-4" />}
        <span>{auditStepStatusLabels[status]}</span>
      </span>
    </>
  );
}
