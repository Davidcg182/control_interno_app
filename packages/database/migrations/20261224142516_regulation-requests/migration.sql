CREATE TYPE "regulation_request_kind" AS ENUM('include', 'change', 'remove');--> statement-breakpoint
CREATE TYPE "regulation_request_status" AS ENUM('pending', 'fulfilled', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TABLE "regulation_requests" (
	"id" uuid PRIMARY KEY,
	"kind" "regulation_request_kind" NOT NULL,
	"norm" text NOT NULL,
	"source_code" text,
	"article_prefixes" text[] NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"status" "regulation_request_status" NOT NULL,
	"closure_id" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"response" text,
	"entity_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "regulation_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "corpus_version_approvals" DROP CONSTRAINT "corpus_version_approvals_source_effective_unique";--> statement-breakpoint
ALTER TABLE "corpus_versions" ADD COLUMN "article_prefixes" text[];--> statement-breakpoint
ALTER TABLE "regulation_ingestions" ADD COLUMN "article_prefixes" text[];--> statement-breakpoint
ALTER TABLE "regulation_ingestions" ADD COLUMN "missing_articles" text[];--> statement-breakpoint
ALTER TABLE "corpus_version_approvals" DROP CONSTRAINT "corpus_version_approvals_pkey";--> statement-breakpoint
ALTER TABLE "corpus_version_approvals" ADD CONSTRAINT "corpus_version_approvals_pkey" PRIMARY KEY("source_id","effective_from");--> statement-breakpoint
CREATE INDEX "corpus_version_approvals_version_idx" ON "corpus_version_approvals" ("version_id");--> statement-breakpoint
CREATE INDEX "regulation_requests_entity_idx" ON "regulation_requests" ("entity_id","requested_at");--> statement-breakpoint
CREATE INDEX "regulation_requests_pending_idx" ON "regulation_requests" ("requested_at") WHERE status = 'pending';--> statement-breakpoint
CREATE POLICY "entity_isolation" ON "regulation_requests" AS PERMISSIVE FOR ALL TO public USING (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid) WITH CHECK (entity_id = nullif(current_setting('app.entity_id', true), '')::uuid);