CREATE TABLE "entity_document_annulments" (
	"id" uuid PRIMARY KEY,
	"document_id" uuid NOT NULL,
	"version_id" uuid CONSTRAINT "entity_document_annulments_version_unique" UNIQUE,
	"retirement_id" uuid CONSTRAINT "entity_document_annulments_retirement_unique" UNIQUE,
	"annulled_by" text NOT NULL,
	"annulled_by_user_id" uuid NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "entity_document_annulments_one_event" CHECK (num_nonnulls("version_id", "retirement_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "entity_document_annulments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "entity_document_versions" DROP CONSTRAINT "entity_document_versions_document_content_unique";--> statement-breakpoint
ALTER TABLE "entity_document_versions" DROP CONSTRAINT "entity_document_versions_document_effective_unique";--> statement-breakpoint
-- By hand: the default gives an id to the retirements that already exist, and is then dropped.
ALTER TABLE "entity_document_retirements" ADD COLUMN "id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "entity_document_retirements" ALTER COLUMN "id" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "entity_document_retirements" ADD COLUMN "retired_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "entity_document_versions" ADD COLUMN "registered_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "entity_document_retirements" DROP CONSTRAINT "entity_document_retirements_pkey";--> statement-breakpoint
ALTER TABLE "entity_document_retirements" ADD PRIMARY KEY ("id");--> statement-breakpoint
ALTER TABLE "entity_document_retirements" ADD CONSTRAINT "entity_document_retirements_id_entity_unique" UNIQUE("id","entity_id");--> statement-breakpoint
CREATE INDEX "entity_document_retirements_document_idx" ON "entity_document_retirements" ("document_id","retired_from");--> statement-breakpoint
CREATE INDEX "entity_document_versions_document_effective_idx" ON "entity_document_versions" ("document_id","effective_from");--> statement-breakpoint
ALTER TABLE "entity_document_annulments" ADD CONSTRAINT "entity_document_annulments_document_fk" FOREIGN KEY ("document_id","entity_id") REFERENCES "entity_documents"("id","entity_id");--> statement-breakpoint
ALTER TABLE "entity_document_annulments" ADD CONSTRAINT "entity_document_annulments_version_fk" FOREIGN KEY ("version_id","entity_id") REFERENCES "entity_document_versions"("id","entity_id");--> statement-breakpoint
ALTER TABLE "entity_document_annulments" ADD CONSTRAINT "entity_document_annulments_retirement_fk" FOREIGN KEY ("retirement_id","entity_id") REFERENCES "entity_document_retirements"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "entity_document_annulments" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);