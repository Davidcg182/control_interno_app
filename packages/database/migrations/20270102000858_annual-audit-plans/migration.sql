CREATE TABLE "annual_audit_plan_annulments" (
	"id" uuid PRIMARY KEY,
	"version_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"annulled_by" uuid NOT NULL,
	"annulled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "annual_audit_plan_annulments_version_unique" UNIQUE("entity_id","version_id"),
	CONSTRAINT "annual_audit_plan_annulments_reason_length" CHECK (char_length("reason") between 10 and 500)
);
--> statement-breakpoint
ALTER TABLE "annual_audit_plan_annulments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "annual_audit_plan_versions" (
	"id" uuid PRIMARY KEY,
	"year" smallint NOT NULL,
	"version" integer NOT NULL,
	"object_key" text NOT NULL,
	"sha256" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid NOT NULL,
	CONSTRAINT "annual_audit_plan_versions_id_entity_unique" UNIQUE("id","entity_id"),
	CONSTRAINT "annual_audit_plan_versions_number_unique" UNIQUE("entity_id","year","version"),
	CONSTRAINT "annual_audit_plan_versions_year_range" CHECK ("year" between 2000 and 2100),
	CONSTRAINT "annual_audit_plan_versions_version_positive" CHECK ("version" > 0),
	CONSTRAINT "annual_audit_plan_versions_sha256_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "annual_audit_plan_versions_size_positive" CHECK ("size_bytes" > 0)
);
--> statement-breakpoint
ALTER TABLE "annual_audit_plan_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "annual_audit_plan_annulments" ADD CONSTRAINT "annual_audit_plan_annulments_version_fk" FOREIGN KEY ("version_id","entity_id") REFERENCES "annual_audit_plan_versions"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "annual_audit_plan_annulments" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "annual_audit_plan_versions" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);