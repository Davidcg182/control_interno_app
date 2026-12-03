CREATE TYPE "audit_participant_role" AS ENUM('lead_auditor', 'auditor');--> statement-breakpoint
CREATE TYPE "audit_type" AS ENUM('internal_control', 'quality', 'occupational_health_safety');--> statement-breakpoint
CREATE TABLE "audit_participants" (
	"audit_id" uuid,
	"user_id" uuid,
	"role" "audit_participant_role" NOT NULL,
	"entity_id" uuid,
	CONSTRAINT "audit_participants_pkey" PRIMARY KEY("entity_id","audit_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "audit_participants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audits" (
	"id" uuid PRIMARY KEY,
	"title" text NOT NULL,
	"type" "audit_type" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "audits_id_entity_unique" UNIQUE("id","entity_id"),
	CONSTRAINT "audits_title_length" CHECK (char_length("title") between 3 and 200)
);
--> statement-breakpoint
ALTER TABLE "audits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "audit_participants_user_idx" ON "audit_participants" ("entity_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_participants_one_lead_idx" ON "audit_participants" ("entity_id","audit_id") WHERE "role" = 'lead_auditor';--> statement-breakpoint
ALTER TABLE "audit_participants" ADD CONSTRAINT "audit_participants_audit_fk" FOREIGN KEY ("audit_id","entity_id") REFERENCES "audits"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_participants" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audits" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);