CREATE TYPE "activity_origin" AS ENUM('user', 'ai', 'auditee');--> statement-breakpoint
CREATE TABLE "activity_log_entries" (
	"id" uuid PRIMARY KEY,
	"recorded_by" uuid NOT NULL,
	"origin" "activity_origin" NOT NULL,
	"action" text NOT NULL,
	"subject_type" text,
	"subject_id" uuid,
	"correlation_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "activity_log_entries_subject_pair" CHECK (("subject_type" is null) = ("subject_id" is null))
);
--> statement-breakpoint
ALTER TABLE "activity_log_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "activity_log_entries_subject_idx" ON "activity_log_entries" ("entity_id","subject_type","subject_id","occurred_at");--> statement-breakpoint
ALTER TABLE "activity_log_entries" ADD CONSTRAINT "activity_log_entries_recorded_by_fk" FOREIGN KEY ("recorded_by","entity_id") REFERENCES "users"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "activity_log_entries" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);