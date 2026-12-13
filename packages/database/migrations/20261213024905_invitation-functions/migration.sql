-- Invitations are matched before any entity is known, and an email is unique across entities: these
-- run as their owner (who bypasses RLS), each bounded to one exact email. plpgsql, because the enum
-- value added by the previous migration cannot be resolved until its transaction commits.
CREATE FUNCTION public.find_pending_invitation(p_email text)
RETURNS TABLE (user_id uuid, entity_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
    SELECT u.id, u.entity_id
      FROM public.users u
     WHERE lower(u.email) = lower(p_email)
       AND u.status = 'invited'::public.user_status
       AND u.invitation_expires_at > now();
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.find_pending_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.find_pending_invitation(text) TO app_runtime;
--> statement-breakpoint
CREATE FUNCTION public.release_expired_invitation(p_email text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  expired uuid;
BEGIN
  SELECT u.id INTO expired
    FROM public.users u
   WHERE lower(u.email) = lower(p_email)
     AND u.status = 'invited'::public.user_status
     AND u.invitation_expires_at <= now()
     FOR UPDATE;
  IF expired IS NULL THEN
    RETURN;
  END IF;
  DELETE FROM public.user_roles r WHERE r.user_id = expired;
  DELETE FROM public.users u WHERE u.id = expired;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.release_expired_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.release_expired_invitation(text) TO app_runtime;
--> statement-breakpoint
CREATE FUNCTION public.email_registered_since(p_email text)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN (
    SELECT u.created_at
      FROM public.users u
     WHERE lower(u.email) = lower(p_email)
       AND (u.status <> 'invited'::public.user_status OR u.invitation_expires_at > now())
  );
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.email_registered_since(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.email_registered_since(text) TO app_runtime;
