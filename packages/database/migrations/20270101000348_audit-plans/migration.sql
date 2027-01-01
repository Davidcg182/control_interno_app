CREATE TABLE "audit_plans" (
	"id" uuid PRIMARY KEY,
	"audit_id" uuid NOT NULL,
	"version" smallint NOT NULL,
	"revision" integer NOT NULL,
	"content" jsonb NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_change_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "audit_plans_id_entity_unique" UNIQUE("id","entity_id"),
	CONSTRAINT "audit_plans_version_unique" UNIQUE("entity_id","audit_id","version")
);
--> statement-breakpoint
ALTER TABLE "audit_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_plans" ADD CONSTRAINT "audit_plans_audit_fk" FOREIGN KEY ("audit_id","entity_id") REFERENCES "audits"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_plans" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);