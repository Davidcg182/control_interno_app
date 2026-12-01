-- Roles are created outside migrations (scripts/bootstrap-roles.ts); this only grants.
-- Where pgvector is not a trusted extension, a superuser creates it beforehand.
CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
REVOKE ALL ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_runtime;
--> statement-breakpoint
-- Default privileges cover every table and sequence the migrating role (the owner) creates later.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;
