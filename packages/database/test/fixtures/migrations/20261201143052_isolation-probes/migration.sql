CREATE TABLE "isolation_probes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"label" text NOT NULL,
	"entity_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "isolation_probes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "isolation_probes" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);