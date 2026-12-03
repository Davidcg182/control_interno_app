-- Each request finds its session before any entity is known, and the purge job crosses entities:
-- app_runtime sees no session row without app.entity_id, so these run as their owner (who
-- bypasses RLS), bounded to one exact token hash or to what is already expired.
CREATE FUNCTION public.resolve_session(p_token_hash text)
RETURNS TABLE (
  id uuid,
  entity_id uuid,
  user_id uuid,
  issuer text,
  subject text,
  created_at timestamptz,
  last_seen_at timestamptz,
  expires_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT s.id, s.entity_id, s.user_id, s.issuer, s.subject, s.created_at, s.last_seen_at, s.expires_at
    FROM public.sessions s
   WHERE s.token_hash = p_token_hash
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.resolve_session(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.resolve_session(text) TO app_runtime;
--> statement-breakpoint
CREATE FUNCTION public.purge_expired_sessions(p_idle interval)
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH purged AS (
    DELETE FROM public.sessions s
     WHERE s.last_seen_at <= now() - p_idle
        OR s.expires_at <= now()
    RETURNING 1
  )
  SELECT count(*)::integer FROM purged
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.purge_expired_sessions(interval) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.purge_expired_sessions(interval) TO app_runtime;
