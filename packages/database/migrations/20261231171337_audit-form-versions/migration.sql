CREATE TABLE "audit_form_versions" (
	"audit_id" uuid,
	"form_code" text,
	"version_id" uuid NOT NULL,
	"pinned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid,
	CONSTRAINT "audit_form_versions_pkey" PRIMARY KEY("entity_id","audit_id","form_code")
);
--> statement-breakpoint
ALTER TABLE "audit_form_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_form_versions" ADD CONSTRAINT "audit_form_versions_audit_fk" FOREIGN KEY ("audit_id","entity_id") REFERENCES "audits"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_form_versions" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);