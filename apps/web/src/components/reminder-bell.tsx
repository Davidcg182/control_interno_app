import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Bell } from 'lucide-react';
import { useState } from 'react';
import type { ReminderNoticeDto } from '@app/platform/contracts';
import {
  completeReminder,
  noticeText,
  reminderNoticesKey,
  reminderNoticesQueryOptions,
} from '@/api/reminders';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export function ReminderBell() {
  const [open, setOpen] = useState(false);
  const notices = useQuery(reminderNoticesQueryOptions);
  const count = notices.data?.notices.length ?? 0;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={`Avisos: ${String(count)}`}>
          <Bell aria-hidden />
          {count > 0 && <span aria-hidden>{count}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        {notices.isError && <p>No se pudieron cargar los avisos.</p>}
        {notices.data?.notices.length === 0 && (
          <p className="text-muted-foreground">No tienes avisos.</p>
        )}
        <ul className="flex flex-col gap-3">
          {notices.data?.notices.map((notice) => (
            <NoticeItem
              key={`${notice.subjectType}:${notice.subjectId}`}
              notice={notice}
              onOpenSubject={() => {
                setOpen(false);
              }}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

function NoticeItem({
  notice,
  onOpenSubject,
}: {
  notice: ReminderNoticeDto;
  onOpenSubject: () => void;
}) {
  const queryClient = useQueryClient();
  const complete = useMutation({
    mutationFn: () => completeReminder(notice),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: reminderNoticesKey }),
  });
  return (
    <li className="flex flex-col gap-1">
      <Link
        to="/audits/$auditId"
        params={{ auditId: notice.subjectId }}
        className="hover:underline"
        onClick={onOpenSubject}
      >
        {noticeText(notice)}
      </Link>
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        disabled={complete.isPending}
        onClick={() => {
          complete.mutate();
        }}
      >
        Marcar como hecho
      </Button>
      {complete.isError && (
        <p role="alert" className="text-sm text-destructive">
          No se pudo marcar como hecho. Intenta de nuevo.
        </p>
      )}
    </li>
  );
}
