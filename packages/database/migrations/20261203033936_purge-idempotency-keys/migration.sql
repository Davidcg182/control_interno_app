-- The purge job crosses entities and app_runtime sees no key without app.entity_id, so this runs as
-- its owner (who bypasses RLS), bounded to keys older than the given age.
CREATE FUNCTION public.purge_idempotency_keys(p_max_age interval)
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH purged AS (
    DELETE FROM public.idempotency_keys k
     WHERE k.created_at <= now() - p_max_age
    RETURNING 1
  )
  SELECT count(*)::integer FROM purged
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purge_idempotency_keys(interval) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.purge_idempotency_keys(interval) TO app_runtime;
