-- Data, not authorization: the heads of control that already exist get what defaultRoles now gives to
-- new ones. A head of control is whoever holds platform:role:assign, whatever the name.
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, granted.capability
  FROM public.role_capabilities rc
 CROSS JOIN unnest(ARRAY[
   'platform:form_template:read',
   'platform:form_template:register',
   'platform:form_template:annul',
   'regulations:document:read',
   'regulations:document:register',
   'regulations:document:retire',
   'regulations:document:annul'
 ]) AS granted(capability)
 WHERE rc.entity_id <> '00000000-0000-7000-8000-0000000000ff'
   AND rc.capability = 'platform:role:assign'
ON CONFLICT DO NOTHING;
