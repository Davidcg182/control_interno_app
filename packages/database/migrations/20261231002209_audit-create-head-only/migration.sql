-- Data, not authorization: only the head creates audits (F1-01). The head is who may assign roles
-- (the F0-21 criterion), so renamed and custom roles are covered without looking at names.
DELETE FROM public.role_capabilities rc
 WHERE rc.capability = 'audits:audit:create'
   AND NOT EXISTS (SELECT 1 FROM public.role_capabilities head
                    WHERE head.entity_id = rc.entity_id AND head.role_id = rc.role_id
                      AND head.capability = 'platform:role:assign');
