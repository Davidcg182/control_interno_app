import { emailStatusLabel, type InvitationState } from '@/api/team';

export function InvitationEmailStatus({ emailStatus }: Pick<InvitationState, 'emailStatus'>) {
  const label = emailStatusLabel({ emailStatus });
  if (!label) return null;
  const color = emailStatus === 'failed' ? 'text-destructive' : 'text-muted-foreground';
  return <span className={`block text-xs ${color}`}>{label}</span>;
}
