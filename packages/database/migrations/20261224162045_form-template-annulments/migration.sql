CREATE TABLE "form_template_annulments" (
	"id" uuid PRIMARY KEY,
	"version_id" uuid NOT NULL CONSTRAINT "form_template_annulments_version_unique" UNIQUE,
	"annulled_by" text NOT NULL,
	"annulled_by_user_id" uuid NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "form_template_annulments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "form_template_versions" DROP CONSTRAINT "form_template_versions_code_version_unique";--> statement-breakpoint
ALTER TABLE "form_template_versions" DROP CONSTRAINT "form_template_versions_code_effective_unique";--> statement-breakpoint
ALTER TABLE "form_template_versions" ADD COLUMN "source_file" text;--> statement-breakpoint
ALTER TABLE "form_template_versions" ADD COLUMN "registered_by" text;--> statement-breakpoint
ALTER TABLE "form_template_versions" ADD COLUMN "registered_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "form_template_versions" ADD CONSTRAINT "form_template_versions_id_entity_unique" UNIQUE("id","entity_id");--> statement-breakpoint
CREATE INDEX "form_template_versions_code_effective_idx" ON "form_template_versions" ("entity_id","code","effective_from");--> statement-breakpoint
ALTER TABLE "form_template_annulments" ADD CONSTRAINT "form_template_annulments_version_fk" FOREIGN KEY ("version_id","entity_id") REFERENCES "form_template_versions"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "form_template_annulments" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);