-- Login lookup before any entity is known: app_runtime sees no row without app.entity_id, so this
-- function runs as its owner (who bypasses RLS) and answers only for one exact active pair.
-- Safe SECURITY DEFINER: fixed search_path, qualified names, no EXECUTE for PUBLIC.
CREATE FUNCTION public.resolve_external_identity(p_issuer text, p_subject text)
RETURNS TABLE (user_id uuid, entity_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT i.user_id, i.entity_id
    FROM public.external_identities i
    JOIN public.users u ON u.id = i.user_id AND u.entity_id = i.entity_id
   WHERE i.issuer = p_issuer
     AND i.subject = p_subject
     AND u.status = 'active'::public.user_status
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.resolve_external_identity(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.resolve_external_identity(text, text) TO app_runtime;
