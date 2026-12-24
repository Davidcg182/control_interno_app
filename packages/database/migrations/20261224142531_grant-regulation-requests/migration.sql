-- Data, not authorization: the roles that already exist get what defaultRoles and operatorRole now
-- give to new ones. A head of control is whoever holds platform:role:assign, whatever the name.
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, granted.capability
  FROM public.role_capabilities rc
 CROSS JOIN unnest(ARRAY[
   'regulations:access',
   'regulations:request:create',
   'regulations:request:read'
 ]) AS granted(capability)
 WHERE rc.entity_id <> '00000000-0000-7000-8000-0000000000ff'
   AND rc.capability = 'platform:role:assign'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, granted.capability
  FROM public.role_capabilities rc
 CROSS JOIN unnest(ARRAY[
   'regulations:source:reactivate',
   'regulations:request:resolve'
 ]) AS granted(capability)
 WHERE rc.entity_id = '00000000-0000-7000-8000-0000000000ff' AND rc.capability = 'operator:access'
ON CONFLICT DO NOTHING;
