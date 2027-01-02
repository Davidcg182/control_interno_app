CREATE TYPE "pdca_phase" AS ENUM('plan', 'do', 'check', 'act');--> statement-breakpoint
CREATE TABLE "checklist_items" (
	"id" uuid PRIMARY KEY,
	"audit_id" uuid NOT NULL,
	"phase" "pdca_phase" NOT NULL,
	"position" integer NOT NULL,
	"question" text NOT NULL,
	"criterion" jsonb,
	"revision" integer NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_change_id" uuid NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "checklist_items_id_entity_unique" UNIQUE("id","entity_id"),
	CONSTRAINT "checklist_items_question_length" CHECK (char_length("question") between 1 and 1000)
);
--> statement-breakpoint
ALTER TABLE "checklist_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "checklist_items_audit_idx" ON "checklist_items" ("entity_id","audit_id") WHERE "removed_at" is null;--> statement-breakpoint
ALTER TABLE "checklist_items" ADD CONSTRAINT "checklist_items_audit_fk" FOREIGN KEY ("audit_id","entity_id") REFERENCES "audits"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "checklist_items" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);