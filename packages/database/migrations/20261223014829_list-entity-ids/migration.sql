-- The operator's screen lists entities across the whole platform: this answers, as its owner, only
-- the ids of the 200 most recent ones. Everything else is read afterwards inside each entity, under
-- its RLS.
CREATE FUNCTION public.list_entity_ids()
RETURNS TABLE (entity_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT e.entity_id
    FROM public.entities e
   ORDER BY e.created_at DESC, e.entity_id DESC
   LIMIT 200
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.list_entity_ids() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.list_entity_ids() TO app_runtime;
