CREATE TYPE "audit_plan_document_kind" AS ENUM('approved', 'signed');--> statement-breakpoint
CREATE TYPE "audit_plan_signer" AS ENUM('lead_auditor', 'process_owner');--> statement-breakpoint
CREATE TABLE "audit_plan_annulments" (
	"plan_id" uuid,
	"reason" text NOT NULL,
	"annulled_by" uuid NOT NULL,
	"annulled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid,
	CONSTRAINT "audit_plan_annulments_pkey" PRIMARY KEY("entity_id","plan_id"),
	CONSTRAINT "audit_plan_annulments_reason_length" CHECK (char_length("reason") between 10 and 500)
);
--> statement-breakpoint
ALTER TABLE "audit_plan_annulments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_plan_approvals" (
	"id" uuid PRIMARY KEY,
	"plan_id" uuid NOT NULL,
	"plan_revision" integer NOT NULL,
	"approved_by" uuid NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"form_version_id" uuid NOT NULL,
	"regulation_versions" jsonb NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "audit_plan_approvals_plan_unique" UNIQUE("entity_id","plan_id")
);
--> statement-breakpoint
ALTER TABLE "audit_plan_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "audit_plan_documents" (
	"id" uuid PRIMARY KEY,
	"plan_id" uuid NOT NULL,
	"kind" "audit_plan_document_kind" NOT NULL,
	"signatures" "audit_plan_signer"[] NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"added_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "audit_plan_documents_sha256_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "audit_plan_documents_size_positive" CHECK ("size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "audit_plan_documents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "audit_plan_documents_plan_idx" ON "audit_plan_documents" ("entity_id","plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audit_plan_documents_one_approved_idx" ON "audit_plan_documents" ("entity_id","plan_id") WHERE "kind" = 'approved';--> statement-breakpoint
ALTER TABLE "audit_plan_annulments" ADD CONSTRAINT "audit_plan_annulments_plan_fk" FOREIGN KEY ("plan_id","entity_id") REFERENCES "audit_plans"("id","entity_id");--> statement-breakpoint
ALTER TABLE "audit_plan_approvals" ADD CONSTRAINT "audit_plan_approvals_plan_fk" FOREIGN KEY ("plan_id","entity_id") REFERENCES "audit_plans"("id","entity_id");--> statement-breakpoint
ALTER TABLE "audit_plan_documents" ADD CONSTRAINT "audit_plan_documents_plan_fk" FOREIGN KEY ("plan_id","entity_id") REFERENCES "audit_plans"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_plan_annulments" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_plan_approvals" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_plan_documents" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);