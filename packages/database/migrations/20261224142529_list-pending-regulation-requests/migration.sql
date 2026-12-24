-- The operator answers the requests of every entity: this lists, as their owner, only the ids of
-- the 200 oldest pending ones. Everything else is read afterwards inside each entity, under its RLS.
CREATE FUNCTION public.list_pending_regulation_requests()
RETURNS TABLE (entity_id uuid, request_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.entity_id, r.id
    FROM public.regulation_requests r
   WHERE r.status = 'pending'
   ORDER BY r.requested_at, r.id
   LIMIT 200
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.list_pending_regulation_requests() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.list_pending_regulation_requests() TO app_runtime;
