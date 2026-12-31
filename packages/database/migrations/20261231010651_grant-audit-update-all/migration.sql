-- Data, not authorization: the head roles that already exist get the capability that defaultRoles
-- gives to new ones, so the head edits any audit without taking part in it (F1-01).
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, 'audits:audit:update_all'
  FROM public.role_capabilities rc
 WHERE rc.capability = 'audits:audit:update'
   AND EXISTS (SELECT 1 FROM public.role_capabilities head
                WHERE head.entity_id = rc.entity_id AND head.role_id = rc.role_id
                  AND head.capability = 'platform:role:assign')
ON CONFLICT DO NOTHING;
