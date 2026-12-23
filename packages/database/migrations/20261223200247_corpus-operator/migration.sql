CREATE TYPE "regulation_ingestion_status" AS ENUM('running', 'created', 'unchanged', 'failed');--> statement-breakpoint
CREATE TABLE "corpus_version_dismissals" (
	"version_id" uuid PRIMARY KEY,
	"source_id" uuid NOT NULL,
	"dismissed_by" text NOT NULL,
	"dismissed_by_user_id" uuid NOT NULL,
	"note" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "regulation_ingestions" (
	"id" uuid PRIMARY KEY,
	"source_id" uuid NOT NULL,
	"status" "regulation_ingestion_status" NOT NULL,
	"failure" text,
	"version_id" uuid,
	"requested_by" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"official_version" text,
	"source_file" text,
	"raw_object_key" text,
	"entity_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "regulation_ingestions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "corpus_versions" DROP CONSTRAINT "corpus_versions_source_content_unique";--> statement-breakpoint
ALTER TABLE "corpus_source_retirements" ADD COLUMN "retired_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "corpus_version_approvals" ADD COLUMN "approved_by_user_id" uuid;--> statement-breakpoint
CREATE INDEX "corpus_versions_source_content_idx" ON "corpus_versions" ("source_id","content_sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "regulation_ingestions_running_unique" ON "regulation_ingestions" ("source_id") WHERE status = 'running';--> statement-breakpoint
CREATE INDEX "regulation_ingestions_latest_idx" ON "regulation_ingestions" ("entity_id","source_id","started_at");--> statement-breakpoint
ALTER TABLE "corpus_version_dismissals" ADD CONSTRAINT "corpus_version_dismissals_version_fk" FOREIGN KEY ("version_id","source_id") REFERENCES "corpus_versions"("id","source_id");--> statement-breakpoint
ALTER TABLE "regulation_ingestions" ADD CONSTRAINT "regulation_ingestions_source_id_corpus_sources_id_fkey" FOREIGN KEY ("source_id") REFERENCES "corpus_sources"("id");--> statement-breakpoint
ALTER TABLE "regulation_ingestions" ADD CONSTRAINT "regulation_ingestions_version_id_corpus_versions_id_fkey" FOREIGN KEY ("version_id") REFERENCES "corpus_versions"("id");--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "regulation_ingestions" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);