CREATE TYPE "audit_suggestion_decision" AS ENUM('applied', 'edited', 'rejected');--> statement-breakpoint
CREATE TABLE "audit_plan_proposals" (
	"id" uuid PRIMARY KEY,
	"audit_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"plan_revision" integer NOT NULL,
	"requested_by" uuid NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"suggestions" jsonb NOT NULL,
	"uncovered_codes" text[] NOT NULL,
	"discarded" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "audit_plan_proposals_id_entity_unique" UNIQUE("id","entity_id")
);
--> statement-breakpoint
ALTER TABLE "audit_plan_proposals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_plan_suggestion_decisions" (
	"suggestion_id" uuid,
	"proposal_id" uuid NOT NULL,
	"decision" "audit_suggestion_decision" NOT NULL,
	"entry_id" uuid NOT NULL,
	"decided_by" uuid NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid,
	CONSTRAINT "audit_plan_suggestion_decisions_pkey" PRIMARY KEY("entity_id","suggestion_id")
);
--> statement-breakpoint
ALTER TABLE "audit_plan_suggestion_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "audit_plan_proposals_audit_idx" ON "audit_plan_proposals" ("entity_id","audit_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_plan_suggestion_decisions_proposal_idx" ON "audit_plan_suggestion_decisions" ("entity_id","proposal_id");--> statement-breakpoint
ALTER TABLE "audit_plan_proposals" ADD CONSTRAINT "audit_plan_proposals_audit_fk" FOREIGN KEY ("audit_id","entity_id") REFERENCES "audits"("id","entity_id");--> statement-breakpoint
ALTER TABLE "audit_plan_proposals" ADD CONSTRAINT "audit_plan_proposals_plan_fk" FOREIGN KEY ("plan_id","entity_id") REFERENCES "audit_plans"("id","entity_id");--> statement-breakpoint
ALTER TABLE "audit_plan_suggestion_decisions" ADD CONSTRAINT "audit_plan_suggestion_decisions_proposal_fk" FOREIGN KEY ("proposal_id","entity_id") REFERENCES "audit_plan_proposals"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_plan_proposals" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_plan_suggestion_decisions" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);