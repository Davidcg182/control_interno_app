CREATE TYPE "entity_status" AS ENUM('active', 'deactivated');--> statement-breakpoint
CREATE TABLE "entity_status_changes" (
	"id" uuid PRIMARY KEY,
	"status" "entity_status" NOT NULL,
	"note" text,
	"changed_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"entity_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "entity_status_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "entities" ADD COLUMN "status" "entity_status" DEFAULT 'active'::"entity_status" NOT NULL;--> statement-breakpoint
CREATE INDEX "entity_status_changes_entity_idx" ON "entity_status_changes" ("entity_id","created_at");--> statement-breakpoint
ALTER TABLE "entity_status_changes" ADD CONSTRAINT "entity_status_changes_entity_fk" FOREIGN KEY ("entity_id") REFERENCES "entities"("entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "entity_status_changes" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);