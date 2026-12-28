-- Data, not authorization: the operator role that already exists in the internal entity gets what
-- operatorRole gives to a new one. Stored anywhere else it would grant nothing.
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, 'operator:entity:deactivate'
  FROM public.role_capabilities rc
 WHERE rc.entity_id = '00000000-0000-7000-8000-0000000000ff' AND rc.capability = 'operator:access'
ON CONFLICT DO NOTHING;
