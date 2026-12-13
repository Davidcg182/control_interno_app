-- Data, not authorization: the Auditor roles that already exist get the new capability that
-- defaultRoles gives to new entities (F0-13, decision 13). A renamed or reduced role is left alone.
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, 'audits:audit:update'
  FROM public.role_capabilities rc
  JOIN public.roles r ON r.id = rc.role_id AND r.entity_id = rc.entity_id
 WHERE r.name = 'Auditor' AND rc.capability = 'audits:audit:create'
ON CONFLICT DO NOTHING;
