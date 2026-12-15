-- The reminder emails run for every entity at once (pnpm reminders:send): this lists, as their
-- owner, only the ids of reminders already within their notice for an active user. Everything else is
-- read afterwards inside each entity, under its RLS.
CREATE FUNCTION public.list_due_reminders(p_today date)
RETURNS TABLE (entity_id uuid, reminder_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.entity_id, r.id
    FROM public.reminders r
    JOIN public.users u ON u.id = r.user_id AND u.entity_id = r.entity_id
   WHERE u.status = 'active'
     AND p_today >= r.due_on - r.early_notice_days
   ORDER BY r.due_on, r.id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.list_due_reminders(date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.list_due_reminders(date) TO app_runtime;
