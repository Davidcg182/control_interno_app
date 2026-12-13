-- Data, not authorization: every existing entity gets the two roles that defaultRoles now gives to
-- new ones (F0-12), and its Auditor role the capability to share its audits.
WITH created AS (
  INSERT INTO public.roles (id, entity_id, name)
  SELECT uuidv7(), e.entity_id, template.name
    FROM public.entities e
   CROSS JOIN (VALUES ('Jefe de Control'), ('Auxiliar')) AS template(name)
  ON CONFLICT (entity_id, name) DO NOTHING
  RETURNING id, entity_id, name
)
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT c.entity_id, c.id, granted.capability
  FROM created c
  JOIN (VALUES
    ('Auxiliar', 'audits:access'),
    ('Auxiliar', 'audits:audit:read'),
    ('Jefe de Control', 'audits:access'),
    ('Jefe de Control', 'audits:audit:read'),
    ('Jefe de Control', 'audits:audit:create'),
    ('Jefe de Control', 'audits:audit:update'),
    ('Jefe de Control', 'audits:participant:assign'),
    ('Jefe de Control', 'audits:audit:read_all'),
    ('Jefe de Control', 'audits:participant:assign_all'),
    ('Jefe de Control', 'platform:access'),
    ('Jefe de Control', 'platform:user:read'),
    ('Jefe de Control', 'platform:user:invite'),
    ('Jefe de Control', 'platform:user:disable'),
    ('Jefe de Control', 'platform:role:assign')
  ) AS granted(role_name, capability) ON granted.role_name = c.name;
--> statement-breakpoint
INSERT INTO public.role_capabilities (entity_id, role_id, capability)
SELECT rc.entity_id, rc.role_id, 'audits:participant:assign'
  FROM public.role_capabilities rc
  JOIN public.roles r ON r.id = rc.role_id AND r.entity_id = rc.entity_id
 WHERE r.name = 'Auditor' AND rc.capability = 'audits:audit:create'
ON CONFLICT DO NOTHING;
