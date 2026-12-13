CREATE TABLE "audit_regulations" (
	"audit_id" uuid,
	"code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"entity_id" uuid,
	CONSTRAINT "audit_regulations_pkey" PRIMARY KEY("entity_id","audit_id","code")
);
--> statement-breakpoint
ALTER TABLE "audit_regulations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_regulations" ADD CONSTRAINT "audit_regulations_audit_fk" FOREIGN KEY ("audit_id","entity_id") REFERENCES "audits"("id","entity_id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "audit_regulations" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);