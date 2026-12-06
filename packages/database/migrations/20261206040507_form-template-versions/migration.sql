CREATE TABLE "form_template_versions" (
	"id" uuid PRIMARY KEY,
	"code" text NOT NULL,
	"form_version" text NOT NULL,
	"title" text NOT NULL,
	"effective_from" date NOT NULL,
	"schema" jsonb NOT NULL,
	"design_object_key" text NOT NULL,
	"design_sha256" text NOT NULL,
	"design_size_bytes" integer NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "form_template_versions_code_version_unique" UNIQUE("entity_id","code","form_version"),
	CONSTRAINT "form_template_versions_code_effective_unique" UNIQUE("entity_id","code","effective_from")
);
--> statement-breakpoint
ALTER TABLE "form_template_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "form_template_versions" ADD CONSTRAINT "form_template_versions_entity_fk" FOREIGN KEY ("entity_id") REFERENCES "entities"("entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "form_template_versions" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);