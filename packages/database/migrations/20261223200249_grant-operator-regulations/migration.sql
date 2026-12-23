-- Data, not authorization: the operator role that already exists in the internal entity gets the
-- capabilities operatorRole gives to a new one. Stored anywhere else they would grant nothing.
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, granted.capability
  FROM public.role_capabilities rc
 CROSS JOIN unnest(ARRAY[
   'regulations:access',
   'regulations:source:read',
   'regulations:source:create',
   'regulations:source:retire',
   'regulations:version:ingest',
   'regulations:version:approve',
   'regulations:version:dismiss'
 ]) AS granted(capability)
 WHERE rc.entity_id = '00000000-0000-7000-8000-0000000000ff' AND rc.capability = 'operator:access'
ON CONFLICT DO NOTHING;
