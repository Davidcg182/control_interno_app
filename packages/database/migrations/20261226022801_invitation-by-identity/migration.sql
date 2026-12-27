-- The account of an invited person is linked when it is created (F0-19), so the first login finds
-- the invitation by that identity and no longer by email: only one exact (issuer, subject) pair.
DROP FUNCTION public.find_pending_invitation(text);
--> statement-breakpoint
CREATE FUNCTION public.find_pending_invitation(p_issuer text, p_subject text)
RETURNS TABLE (user_id uuid, entity_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id, u.entity_id
    FROM public.external_identities i
    JOIN public.users u ON u.id = i.user_id AND u.entity_id = i.entity_id
   WHERE i.issuer = p_issuer
     AND i.subject = p_subject
     AND u.status = 'invited'::public.user_status
     AND u.invitation_expires_at > now()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.find_pending_invitation(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.find_pending_invitation(text, text) TO app_runtime;
--> statement-breakpoint
-- Same signature and grants; it also deletes the identity, which has no cascade.
CREATE OR REPLACE FUNCTION public.release_expired_invitation(p_email text)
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
  DELETE FROM public.external_identities i WHERE i.user_id = expired;
  DELETE FROM public.users u WHERE u.id = expired;
END
$$;
