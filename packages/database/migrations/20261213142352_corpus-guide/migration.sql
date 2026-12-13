ALTER TYPE "corpus_locator_kind" ADD VALUE 'document_section';--> statement-breakpoint
ALTER TYPE "corpus_source_kind" ADD VALUE 'guide';--> statement-breakpoint
ALTER TABLE "corpus_chunks" ADD COLUMN "path" text;--> statement-breakpoint
ALTER TABLE "corpus_chunks" ADD COLUMN "pages" integer[];--> statement-breakpoint
ALTER TABLE "corpus_versions" ADD COLUMN "official_version" text;--> statement-breakpoint
ALTER TABLE "corpus_versions" ADD COLUMN "source_file" text;--> statement-breakpoint
ALTER TABLE "corpus_versions" ADD COLUMN "page_count" integer;--> statement-breakpoint
CREATE INDEX "corpus_chunks_path_idx" ON "corpus_chunks" ("version_id","path");