-- Every login, every request and every reminder email goes through one of these three functions: a
-- deactivated entity gets nothing from them, whatever the identity provider still allows. Same
-- signatures, so owner and grants stay. Why: docs/diseno/025-F0-20-baja-entidad.md.
CREATE OR REPLACE FUNCTION public.resolve_external_identity(p_issuer text, p_subject text)
RETURNS TABLE (user_id uuid, entity_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT i.user_id, i.entity_id
    FROM public.external_identities i
    JOIN public.users u ON u.id = i.user_id AND u.entity_id = i.entity_id
    JOIN public.entities e ON e.entity_id = u.entity_id
   WHERE i.issuer = p_issuer
     AND i.subject = p_subject
     AND u.status = 'active'::public.user_status
     AND e.status = 'active'::public.entity_status
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.find_pending_invitation(p_issuer text, p_subject text)
RETURNS TABLE (user_id uuid, entity_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id, u.entity_id
    FROM public.external_identities i
    JOIN public.users u ON u.id = i.user_id AND u.entity_id = i.entity_id
    JOIN public.entities e ON e.entity_id = u.entity_id
   WHERE i.issuer = p_issuer
     AND i.subject = p_subject
     AND u.status = 'invited'::public.user_status
     AND u.invitation_expires_at > now()
     AND e.status = 'active'::public.entity_status
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.list_due_reminders(p_today date)
RETURNS TABLE (entity_id uuid, reminder_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.entity_id, r.id
    FROM public.reminders r
    JOIN public.users u ON u.id = r.user_id AND u.entity_id = r.entity_id
    JOIN public.entities e ON e.entity_id = r.entity_id
   WHERE u.status = 'active'::public.user_status
     AND e.status = 'active'::public.entity_status
     AND p_today >= r.due_on - r.early_notice_days
   ORDER BY r.due_on, r.id
$$;
