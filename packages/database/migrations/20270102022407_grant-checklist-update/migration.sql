-- Data, not authorization: the roles that already exist get what defaultRoles now gives to new ones:
-- whoever edits audits, and the seeded assistant. Another role that only reads stays as it is.
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, 'audits:checklist:update'
  FROM public.role_capabilities rc
  JOIN public.roles r ON r.id = rc.role_id AND r.entity_id = rc.entity_id
 WHERE rc.entity_id <> '00000000-0000-7000-8000-0000000000ff'
   AND (rc.capability = 'audits:audit:update'
        OR (r.name = 'Auxiliar' AND rc.capability = 'audits:audit:read'))
ON CONFLICT DO NOTHING;
